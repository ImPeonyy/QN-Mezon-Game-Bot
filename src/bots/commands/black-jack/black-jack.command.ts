import { Injectable } from '@nestjs/common';
import { BotCommand, CommandContext } from '../command.interface';
import { MiscService } from '@/modules/misc/misc.service';
import { MezonClientService } from '@libs/mezon-client/mezon-client.service';
import { InteractiveMessageService } from '@/libs/interactive-message/interactive-message.service';
import { ButtonComponent, ChannelMessageContent, EButtonMessageStyle, EMessageComponentType } from 'mezon-sdk';
import { getRandomPastelHexColor, sameMezonId } from '@/utils';
import { InteractiveMessage, MessageButtonClickedEvent } from '@/constants';

type DealtSpecial = 'xi-bang' | 'xi-dach' | null;
type TurnSide = 'player' | 'dealer';
type GameOutcome = 'player' | 'dealer' | 'draw';

const SUITS = ['♠', '♥', '♦', '♣'] as const;
const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'] as const;

@Injectable()
export class BlackJackCommand implements BotCommand {
    name = 'xd';
    isPublic = true;

    private readonly requestImageUrl =
        'https://ss-images.saostar.vn/2018/12/31/4357621/tenor.gif';
    private readonly winImageUrl = 'https://media.giphy.com/media/v1.Y2lkPTc5MGI3NjExYWoyazMyaTUyaDc2a2x4aDVzZTJ6dGJ5a2N6Mm9ibzUyZ3FkeGF5dCZlcD12MV9naWZzX3NlYXJjaCZjdD1n/0bBGQgpJTUfTVzY6Xo/giphy.gif';
    private readonly loseImageUrl = 'https://media.giphy.com/media/v1.Y2lkPTc5MGI3NjExODNucmM5cGFyZmJtcGNhOW9samdxc25vaWF1YTg4aWQzbXR3MmUyaSZlcD12MV9naWZzX3NlYXJjaCZjdD1n/8gQR12M5d4kPMRYoC1/giphy.gif';
    private readonly drawImageUrl = 'https://res.cloudinary.com/do2rk0jz8/image/upload/v1775920851/bj-tie_rsbf1r.png';

    constructor(
        private readonly mezonClientService: MezonClientService,
        private readonly miscService: MiscService,
        private readonly imService: InteractiveMessageService,
    ) {}

    /**
     * Chuẩn hóa payload nút (snake_case / camelCase) và người bấm: một số bản SDK/server đặt user ở `sender_id`.
     */
    private parseButtonClicked(raw: unknown): {
        messageId: string;
        channelId: string;
        buttonId: string;
        actorId: string;
    } {
        const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
        const pick = (snake: string, camel: string): string => {
            const a = o[snake];
            const b = o[camel];
            const v = a != null && String(a) !== '' ? a : b;
            return v != null ? String(v) : '';
        };
        const messageId = pick('message_id', 'messageId');
        const channelId = pick('channel_id', 'channelId');
        const buttonId = pick('button_id', 'buttonId');
        const userId = pick('user_id', 'userId');
        const senderId = pick('sender_id', 'senderId');
        const uid = userId.trim();
        const sid = senderId.trim();
        const actorId =
            uid && uid !== '0' ? uid : sid && sid !== '0' ? sid : uid || sid || '';

        return { messageId, channelId, buttonId, actorId };
    }

    private safeJsonForLog(value: unknown): string {
        try {
            return JSON.stringify(value);
        } catch {
            return '[không stringify được]';
        }
    }

    private getDisplayName(name: string | undefined, userId: string): string {
        if (name && name.trim().length > 0) {
            return name;
        }
        return `<@${userId}>`;
    }

    private getMentionInfo(event: CommandContext['event']): { id?: string; name?: string } {
        const mention = event.mentions?.[0] as any;
        if (!mention) {
            return {};
        }

        const id = mention.user_id || mention.id || mention.user?.id;
        const name =
            mention.display_name ||
            mention.username ||
            mention.user?.display_name ||
            mention.user?.username ||
            mention.name;

        return { id, name };
    }

    private getOpponentNameFromContent(content?: string): string | undefined {
        if (!content) {
            return undefined;
        }

        const normalized = content.trim();
        const match = normalized.match(/^\*\S+\s+xd\s+@(.+)$/i);
        if (!match || !match[1]) {
            return undefined;
        }

        const extractedName = match[1].trim();
        return extractedName.length > 0 ? extractedName : undefined;
    }

    private createDeck(): string[] {
        const deck: string[] = [];
        for (const s of SUITS) {
            for (const r of RANKS) {
                deck.push(`${r}${s}`);
            }
        }
        return deck;
    }

    private shuffle<T>(arr: T[]): T[] {
        const a = [...arr];
        for (let i = a.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [a[i], a[j]] = [a[j], a[i]];
        }
        return a;
    }

    private cardRank(card: string): string {
        if (card.startsWith('10')) return '10';
        return card[0];
    }

    private rankValueNonAce(rank: string): number {
        if (rank === 'A') return 0;
        if (['J', 'Q', 'K', '10'].includes(rank)) return 10;
        return parseInt(rank, 10);
    }

    /** Điểm tối ưu theo rule Ace: ≤3 lá thử 1/10/11; ≥4 lá mọi A = 1 */
    private bestScore(cards: string[]): { score: number; bust: boolean } {
        const ranks = cards.map((c) => this.cardRank(c));
        const n = cards.length;
        const aceCount = ranks.filter((r) => r === 'A').length;
        const nonAceSum = ranks.filter((r) => r !== 'A').reduce((s, r) => s + this.rankValueNonAce(r), 0);

        if (n >= 4) {
            const sum = nonAceSum + aceCount;
            return { score: sum, bust: sum > 21 };
        }

        const choices = [1, 10, 11];
        let best = -1;
        const dfs = (i: number, acc: number) => {
            if (i === aceCount) {
                const t = nonAceSum + acc;
                if (t <= 21 && t > best) best = t;
                return;
            }
            for (const v of choices) dfs(i + 1, acc + v);
        };
        dfs(0, 0);

        if (best >= 0) return { score: best, bust: false };

        let minTotal = Infinity;
        const dfsMin = (i: number, acc: number) => {
            if (i === aceCount) {
                minTotal = Math.min(minTotal, nonAceSum + acc);
                return;
            }
            for (const v of choices) dfsMin(i + 1, acc + v);
        };
        dfsMin(0, 0);
        return { score: minTotal, bust: true };
    }

    private dealtSpecial(firstTwo: string[]): DealtSpecial {
        if (firstTwo.length < 2) return null;
        const r0 = this.cardRank(firstTwo[0]);
        const r1 = this.cardRank(firstTwo[1]);
        const isA = (r: string) => r === 'A';
        const isTen = (r: string) => ['10', 'J', 'Q', 'K'].includes(r);
        if (isA(r0) && isA(r1)) return 'xi-bang';
        if ((isA(r0) && isTen(r1)) || (isTen(r0) && isA(r1))) return 'xi-dach';
        return null;
    }

    private specialPower(s: DealtSpecial): number {
        if (s === 'xi-bang') return 2;
        if (s === 'xi-dach') return 1;
        return 0;
    }

    /** Chỉ Xì Bàng / Xì Dách sau khi chia 2 lá đầu */
    private resolveInstantDeal(playerHand: string[], dealerHand: string[]): GameOutcome | null {
        const p = this.dealtSpecial(playerHand);
        const d = this.dealtSpecial(dealerHand);
        if (!p && !d) return null;
        if (p && !d) return 'player';
        if (!p && d) return 'dealer';
        const pw = this.specialPower(p);
        const dw = this.specialPower(d);
        if (pw > dw) return 'player';
        if (dw > pw) return 'dealer';
        return 'draw';
    }

    /**
     * Một nguồn duy nhất: điểm tối ưu + nhãn tay cho UI và so kèo (mỗi lượt / mỗi lần refresh).
     */
    private evaluateHandForTurn(cards: string[]): {
        best: { score: number; bust: boolean };
        spec: DealtSpecial;
        isLinh: boolean;
        tagLabels: string[];
        totalLineMd: string;
        cardsLineMd: string;
    } {
        const best = this.bestScore(cards);
        const spec: DealtSpecial =
            cards.length >= 2 ? this.dealtSpecial(cards.slice(0, 2)) : null;
        const isLinh = cards.length === 5 && !best.bust && best.score <= 21;

        const tagLabels: string[] = [];
        if (spec === 'xi-bang') tagLabels.push('Xì Bàng');
        if (spec === 'xi-dach') tagLabels.push('Xì Dách');
        if (isLinh) tagLabels.push('Linh');

        const hideNumericTotal = spec === 'xi-bang' || spec === 'xi-dach';
        const totalLineMd = hideNumericTotal
            ? ''
            : best.bust
              ? '**Tổng:** Quắc (>21)'
              : `**Tổng:** ${best.score}`;

        /** Một khối code cho cả tay; hai dấu cách giữa các lá cho dễ đọc. */
        const cardsLineMd =
            cards.length === 0 ? '—' : `\`${cards.join(' | ')}\``;

        return { best, spec, isLinh, tagLabels, totalLineMd, cardsLineMd };
    }

    private handTierAndScore(hand: string[]): { tier: number; score: number } {
        const ev = this.evaluateHandForTurn(hand);
        const { best, spec, isLinh } = ev;
        let tier: number;
        if (spec === 'xi-bang') tier = 4;
        else if (spec === 'xi-dach') tier = 3;
        else if (isLinh) tier = 2;
        else tier = 1;
        return { tier, score: best.score };
    }

    private compareStandingHands(playerHand: string[], dealerHand: string[]): GameOutcome {
        const pb = this.bestScore(playerHand);
        const db = this.bestScore(dealerHand);
        /** Cả hai quắc → hòa (không ưu tiên ai rút trước). */
        if (pb.bust && db.bust) return 'draw';
        if (pb.bust) return 'dealer';
        if (db.bust) return 'player';
        const p = this.handTierAndScore(playerHand);
        const d = this.handTierAndScore(dealerHand);
        if (p.tier !== d.tier) return p.tier > d.tier ? 'player' : 'dealer';
        /** Cùng hạng và cùng điểm → hòa (không tính thứ tự lượt). */
        if (p.score !== d.score) return p.score > d.score ? 'player' : 'dealer';
        return 'draw';
    }

    private formatResultHandBlock(name: string, role: string, hand: string[]): string {
        const ev = this.evaluateHandForTurn(hand);
        const lines = [`**${name}** (${role})`, ev.totalLineMd, `**Bài:** ${ev.cardsLineMd}`].filter(
            (line) => line.length > 0,
        );
        if (ev.tagLabels.length) {
            lines.push(ev.tagLabels.join(' · '));
        }
        return lines.join('\n');
    }

    public getRequestMessage(dealerName: string, playerName: string): ChannelMessageContent {
        const acceptButton: ButtonComponent = {
            id: 'xd-accept',
            type: EMessageComponentType.BUTTON,
            component: { label: 'Chấp nhận', style: EButtonMessageStyle.SUCCESS },
        };
        const declineButton: ButtonComponent = {
            id: 'xd-decline',
            type: EMessageComponentType.BUTTON,
            component: { label: 'Từ chối', style: EButtonMessageStyle.DANGER },
        };
        return {
            embed: [
                {
                    color: getRandomPastelHexColor(),
                    title: '🎴 Xì Dách (Blackjack)',
                    description: `${dealerName} (Nhà cái) mời ${playerName} chơi Xì Dách 1v1.`,
                    image: { url: this.requestImageUrl },
                },
            ],
            components: [{ components: [acceptButton, declineButton] }],
        };
    }

    public getRejectMessage(name: string): ChannelMessageContent {
        return { t: `${name} đã từ chối ván Xì Dách.` };
    }

    public getTimeoutMessage(): ChannelMessageContent {
        return { t: 'Hết thời gian chờ 5 phút, ván Xì Dách đã đóng.' };
    }

    private outcomeDescription(
        outcome: GameOutcome,
        playerName: string,
        dealerName: string,
        suffix = '',
    ): string {
        const tail = suffix ? `\n${suffix}` : '';
        if (outcome === 'draw') return `Kết quả: Hòa.${tail}`;
        if (outcome === 'player') return `Người thắng: ${playerName} (Người chơi).${tail}`;
        return `Người thắng: ${dealerName} (Nhà cái).${tail}`;
    }

    private resultImageUrlForOutcome(outcome: GameOutcome): string {
        if (outcome === 'draw') return this.drawImageUrl;
        if (outcome === 'player') return this.winImageUrl;
        return this.loseImageUrl;
    }

    private buildResultEmbed(
        title: string,
        playerName: string,
        playerHand: string[],
        dealerName: string,
        dealerHand: string[],
        outcome: GameOutcome,
        extra?: string,
    ): ChannelMessageContent {
        const desc = [
            this.formatResultHandBlock(playerName, 'Người chơi', playerHand),
            '',
            this.formatResultHandBlock(dealerName, 'Nhà cái', dealerHand),
            '',
            this.outcomeDescription(outcome, playerName, dealerName, extra || ''),
        ].join('\n');

        return {
            embed: [
                {
                    color: getRandomPastelHexColor(),
                    title,
                    description: desc,
                    image: { url: this.resultImageUrlForOutcome(outcome) },
                },
            ],
        };
    }

    private drawButton(): ButtonComponent {
        return {
            id: 'xd-draw',
            type: EMessageComponentType.BUTTON,
            component: { label: 'Rút bài', style: EButtonMessageStyle.PRIMARY },
        };
    }

    private standButton(): ButtonComponent {
        return {
            id: 'xd-stand',
            type: EMessageComponentType.BUTTON,
            component: { label: 'Dừng', style: EButtonMessageStyle.SUCCESS },
        };
    }

    private buildEphemeralContent(session: InteractiveMessage, viewerRole: TurnSide): ChannelMessageContent {
        const dealerId = session.challengerId as string;
        const playerId = session.opponentId as string;
        const dealerName = session.challengerName || this.getDisplayName(undefined, dealerId);
        const playerName = session.opponentName || this.getDisplayName(undefined, playerId);
        const playerHand = session.bjPlayerHand || [];
        const dealerHand = session.bjDealerHand || [];
        const turn = session.bjTurn || 'player';
        const isPlayerViewer = viewerRole === 'player';
        const myHand = isPlayerViewer ? playerHand : dealerHand;
        const ev = this.evaluateHandForTurn(myHand);
        const { score, bust } = ev.best;
        const canAct =
            (turn === 'player' && isPlayerViewer && !session.bjPlayerStood) ||
            (turn === 'dealer' && !isPlayerViewer && !session.bjDealerStood);

        const turnLine =
            turn === 'player'
                ? isPlayerViewer
                    ? '**Đến lượt bạn** (Người chơi).'
                    : `Chờ **${playerName}** (Người chơi).`
                : isPlayerViewer
                  ? `Chờ **${dealerName}** (Nhà cái).`
                  : '**Đến lượt bạn** (Nhà cái).';

        const statusParts = [
            `**Vai trò:** ${isPlayerViewer ? 'Người chơi' : 'Nhà cái'}`,
            ev.totalLineMd,
            `**Bài:** ${ev.cardsLineMd}`,
            ...(ev.tagLabels.length ? [ev.tagLabels.join(' · ')] : []),
            myHand.length >= 5 ? 'Đã đủ 5 lá — tự động dừng.' : '',
            turnLine,
        ].filter(Boolean);

        const rows: ButtonComponent[] = [];
        if (canAct && !bust && myHand.length < 5) {
            rows.push(this.drawButton());
            if (score >= 16) rows.push(this.standButton());
        }

        return {
            embed: [
                {
                    color: getRandomPastelHexColor(),
                    title: '🎴 Xì Dách — Bài của bạn',
                    description: statusParts.join('\n'),
                },
            ],
            ...(rows.length ? { components: [{ components: rows }] } : {}),
        };
    }

    private patchSession(mainMessageId: string, patch: Partial<InteractiveMessage>) {
        this.imService.updateByMessage(this.name, mainMessageId, patch);
    }

    /** Chỉ gọi một lần khi vào ván — tạo 2 tin ephemeral, lưu id để refresh (xóa + gửi lại). */
    private async sendInitialEphemeralHands(channelId: string, session: InteractiveMessage) {
        const dealerId = session.challengerId as string;
        const playerId = session.opponentId as string;
        const mainId = session.message.id;

        const pContent = this.buildEphemeralContent(session, 'player');
        const dContent = this.buildEphemeralContent(session, 'dealer');

        const pAck = await this.mezonClientService.sendEphemeralMessage(
            channelId,
            playerId,
            pContent,
        );
        const dAck = await this.mezonClientService.sendEphemeralMessage(
            channelId,
            dealerId,
            dContent,
        );
        await this.mezonClientService.deleteEphemeralMessage(channelId, playerId, pAck?.message_id!);
        await this.mezonClientService.deleteEphemeralMessage(channelId, dealerId, dAck?.message_id!);
        this.patchSession(mainId, {
            bjPlayerEphemeralId: pAck?.message_id,
            bjDealerEphemeralId: dAck?.message_id,
        });
    }

    /**
     * Chỉ refresh ephemeral của **một** người (người vừa tương tác): xóa tin cũ của họ rồi gửi lại.
     */
    private async refreshEphemeralForViewer(
        channelId: string,
        session: InteractiveMessage,
        viewer: TurnSide,
    ): Promise<void> {
        const dealerId = session.challengerId as string;
        const playerId = session.opponentId as string;
        const mainId = session.message.id;

        const isPlayer = viewer === 'player';
        const receiverId = isPlayer ? playerId : dealerId;
        const oldId = isPlayer ? session.bjPlayerEphemeralId : session.bjDealerEphemeralId;

        if (!oldId) {
            return;
        }

        await this.mezonClientService.deleteEphemeralMessage(channelId, receiverId, oldId);

        const content = this.buildEphemeralContent(session, viewer);
        const ack = await this.mezonClientService.sendEphemeralMessage(
            channelId,
            receiverId,
            content,
        );

        if (!ack?.message_id) {
            return;
        }

        this.patchSession(mainId, {
            ...(isPlayer ? { bjPlayerEphemeralId: ack.message_id } : { bjDealerEphemeralId: ack.message_id }),
        });
    }

    private async cleanupEphemerals(channelId: string, session: InteractiveMessage) {
        const dealerId = session.challengerId as string;
        const playerId = session.opponentId as string;
        if (session.bjPlayerEphemeralId) {
            await this.mezonClientService.deleteEphemeralMessage(
                channelId,
                playerId,
                session.bjPlayerEphemeralId,
            );
        }
        if (session.bjDealerEphemeralId) {
            await this.mezonClientService.deleteEphemeralMessage(
                channelId,
                dealerId,
                session.bjDealerEphemeralId,
            );
        }
    }

    private async finishGame(
        channelId: string,
        repliedMessage: CommandContext['repliedMessage'],
        session: InteractiveMessage,
        outcome: GameOutcome,
        title: string,
        extra?: string,
    ) {
        const playerHand = session.bjPlayerHand || [];
        const dealerHand = session.bjDealerHand || [];
        const playerName = session.opponentName || this.getDisplayName(undefined, session.opponentId as string);
        const dealerName = session.challengerName || this.getDisplayName(undefined, session.challengerId as string);

        await this.cleanupEphemerals(channelId, session);

        await this.mezonClientService.sendChannelMessage(
            channelId,
            this.buildResultEmbed(title, playerName, playerHand, dealerName, dealerHand, outcome, extra),
        );

        const participants = session.participants || [];
        for (const playerId of participants) {
            await this.imService.forceClose(playerId, this.name);
        }
    }

    private async onBothStood(channelId: string, repliedMessage: CommandContext['repliedMessage'], session: InteractiveMessage) {
        const outcome = this.compareStandingHands(session.bjPlayerHand || [], session.bjDealerHand || []);
        await this.finishGame(channelId, repliedMessage, session, outcome, '🏁 Kết quả Xì Dách');
    }

    async execute(ctx: CommandContext) {
        const { event, repliedMessage } = ctx;

        try {
            const dealerId = event.sender_id;
            const mentionInfo = this.getMentionInfo(event);
            const playerId = mentionInfo.id;
            const playerNameFromContent = this.getOpponentNameFromContent(event.content?.t);

            if (!dealerId || !playerId) {
                await this.mezonClientService.updateMessage(repliedMessage, {
                    t: 'Dùng lệnh: *qn xd @người-chơi',
                });
                return;
            }

            const dealerName = this.getDisplayName(event.display_name || event.username, dealerId);
            const playerName = this.getDisplayName(playerNameFromContent || mentionInfo.name, playerId);

            if (dealerId === playerId) {
                await this.mezonClientService.updateMessage(repliedMessage, {
                    t: 'Bạn không thể mời chính mình.',
                });
                return;
            }

            await this.mezonClientService.updateMessage(repliedMessage, this.getRequestMessage(dealerName, playerName));

            const expireTimer = setTimeout(async () => {
                await this.imService.forceClose(dealerId, this.name, this.getTimeoutMessage().t as string);
                await this.imService.forceClose(playerId, this.name);
            }, 5 * 60 * 1000);

            const channelId = String(repliedMessage.channel.id ?? '').trim();

            const baseSession = {
                message: repliedMessage,
                expireTimer,
                type: this.name,
                participants: [dealerId, playerId],
                challengerId: dealerId,
                opponentId: playerId,
                challengerName: dealerName,
                opponentName: playerName,
                phase: 'request' as const,
                bjPhase: 'request' as const,
            };

            await this.imService.register({ userId: dealerId, ...baseSession });
            await this.imService.register({ userId: playerId, ...baseSession });

            this.mezonClientService.getClient().onMessageButtonClicked(async (rawEv: MessageButtonClickedEvent) => {
                try {
                    const { messageId, channelId, buttonId, actorId } = this.parseButtonClicked(rawEv);

                    if (!sameMezonId(channelId, repliedMessage.channel.id)) {
                        return;
                    }

                    let session = this.imService.findBlackjackSession(messageId);
                    if (!session && (buttonId === 'xd-draw' || buttonId === 'xd-stand')) {
                        session = this.imService.findBlackjackPlayingSessionByParticipant(channelId, actorId);
                    }
                    if (!session || !sameMezonId(session.message.id, repliedMessage.id)) {
                        return;
                    }

                    if (buttonId === 'xd-accept' || buttonId === 'xd-decline') {
                        if (!sameMezonId(session.opponentId, actorId)) {
                            return;
                        }
                    }

                    if (session.bjPhase === 'finished') {
                        return;
                    }

                    if (buttonId === 'xd-decline') {
                        await this.mezonClientService.updateMessage(
                            repliedMessage,
                            this.getRejectMessage(session.opponentName || this.getDisplayName(undefined, actorId)),
                        );
                        for (const pid of [session.challengerId, session.opponentId]) {
                            if (pid) await this.imService.forceClose(pid, this.name);
                        }
                        return;
                    }

                    if (buttonId === 'xd-accept') {
                        const deck = this.shuffle(this.createDeck());
                        const c0 = deck.pop()!;
                        const c1 = deck.pop()!;
                        const c2 = deck.pop()!;
                        const c3 = deck.pop()!;
                        const playerHand: string[] = [c0, c2];
                        const dealerHand: string[] = [c1, c3];

                        const instant = this.resolveInstantDeal(playerHand, dealerHand);
                        if (instant !== null) {
                            this.patchSession(repliedMessage.id, {
                                bjPhase: 'finished',
                                bjPlayerHand: playerHand,
                                bjDealerHand: dealerHand,
                                bjDeck: deck,
                            });
                            const live = this.imService.findBlackjackSession(repliedMessage.id)!;
                            let extra = '';
                            if (instant === 'draw') extra = 'Cùng loại bài đặc biệt (Xì Bàng / Xì Dách).';
                            await this.finishGame(
                                channelId,
                                repliedMessage,
                                live,
                                instant,
                                '⚡ Kết thúc ngay sau khi chia bài',
                                extra,
                            );
                            return;
                        }

                        this.patchSession(repliedMessage.id, {
                            bjPhase: 'playing',
                            bjDeck: deck,
                            bjPlayerHand: playerHand,
                            bjDealerHand: dealerHand,
                            bjTurn: 'player',
                            bjPlayerStood: false,
                            bjDealerStood: false,
                            phase: 'playing',
                        });

                        await this.mezonClientService.updateMessage(repliedMessage, {
                            embed: [
                                {
                                    color: getRandomPastelHexColor(),
                                    title: '🎴 Xì Dách đang diễn ra',
                                    description:
                                        'Mỗi người xem bài riêng qua tin nhắn tạm thời. Người chơi đi trước.',
                                },
                            ],
                        });

                        const playingSession = this.imService.findBlackjackSession(repliedMessage.id)!;
                        await this.sendInitialEphemeralHands(channelId, playingSession);
                        return;
                    }

                    if (buttonId !== 'xd-draw' && buttonId !== 'xd-stand') {
                        return;
                    }

                    if (session.bjPhase !== 'playing') {
                        return;
                    }

                    // Ephemeral chỉ 1 người thấy / bấm: actor phải trùng người nhận đúng tin ephemeral đó
                    const onPlayerEphemeral = sameMezonId(messageId, session.bjPlayerEphemeralId);
                    const onDealerEphemeral = sameMezonId(messageId, session.bjDealerEphemeralId);
                    if (onPlayerEphemeral && !sameMezonId(actorId, session.opponentId)) {
                        return;
                    }
                    if (onDealerEphemeral && !sameMezonId(actorId, session.challengerId)) {
                        return;
                    }
                    if (!onPlayerEphemeral && !onDealerEphemeral) {
                        if (
                            !sameMezonId(actorId, session.opponentId) &&
                            !sameMezonId(actorId, session.challengerId)
                        ) {
                            return;
                        }
                    }

                    const turn = session.bjTurn || 'player';
                    const isPlayerTurn = turn === 'player';
                    if (isPlayerTurn && !sameMezonId(actorId, session.opponentId)) {
                        return;
                    }
                    if (!isPlayerTurn && !sameMezonId(actorId, session.challengerId)) {
                        return;
                    }

                    /** Chỉ gửi lại ephemeral cho người vừa bấm nút. */
                    const ephemeralViewer: TurnSide = sameMezonId(actorId, session.opponentId)
                        ? 'player'
                        : 'dealer';

                    const playerHand = [...(session.bjPlayerHand || [])];
                    const dealerHand = [...(session.bjDealerHand || [])];
                    let deck = [...(session.bjDeck || [])];

                    if (buttonId === 'xd-stand') {
                        const hand = isPlayerTurn ? playerHand : dealerHand;
                        const { score, bust } = this.bestScore(hand);
                        if (bust || hand.length >= 5) {
                            return;
                        }
                        if (score < 16) {
                            return;
                        }

                        if (isPlayerTurn) {
                            this.patchSession(repliedMessage.id, { bjPlayerStood: true, bjTurn: 'dealer' });
                        } else {
                            this.patchSession(repliedMessage.id, { bjDealerStood: true });
                        }

                        const s2 = this.imService.findBlackjackSession(repliedMessage.id)!;
                        if (s2.bjPlayerStood && s2.bjDealerStood) {
                            await this.onBothStood(channelId, repliedMessage, s2);
                        } else if (isPlayerTurn) {
                            await this.refreshEphemeralForViewer(channelId, s2, 'player');
                            await this.refreshEphemeralForViewer(
                                channelId,
                                this.imService.findBlackjackSession(repliedMessage.id)!,
                                'dealer',
                            );
                        } else {
                            await this.refreshEphemeralForViewer(channelId, s2, 'dealer');
                        }
                        return;
                    }

                    const hand = isPlayerTurn ? playerHand : dealerHand;
                    if (hand.length >= 5) {
                        return;
                    }
                    const { bust: bustBefore } = this.bestScore(hand);
                    if (bustBefore) {
                        return;
                    }

                    const card = deck.pop();
                    if (!card) {
                        return;
                    }
                    hand.push(card);

                    const { bust: bustAfter } = this.bestScore(hand);

                    this.patchSession(repliedMessage.id, {
                        bjPlayerHand: isPlayerTurn ? hand : playerHand,
                        bjDealerHand: isPlayerTurn ? dealerHand : hand,
                        bjDeck: deck,
                    });

                    const s3 = this.imService.findBlackjackSession(repliedMessage.id)!;

                    if (bustAfter) {
                        if (isPlayerTurn) {
                            this.patchSession(repliedMessage.id, {
                                bjPlayerStood: true,
                                bjTurn: 'dealer',
                            });
                            const afterPlayerBust = this.imService.findBlackjackSession(repliedMessage.id)!;
                            await this.refreshEphemeralForViewer(channelId, afterPlayerBust, 'player');
                            await this.refreshEphemeralForViewer(
                                channelId,
                                this.imService.findBlackjackSession(repliedMessage.id)!,
                                'dealer',
                            );
                            return;
                        }
                        const outcome = this.compareStandingHands(
                            s3.bjPlayerHand || [],
                            s3.bjDealerHand || [],
                        );
                        const extra =
                            outcome === 'draw'
                                ? 'Cả hai đều quắc — hòa.'
                                : 'Nhà cái quắc.';
                        await this.finishGame(
                            channelId,
                            repliedMessage,
                            s3,
                            outcome,
                            '💥 Quắc — kết thúc ván',
                            extra,
                        );
                        return;
                    }

                    if (hand.length >= 5) {
                        if (isPlayerTurn) {
                            this.patchSession(repliedMessage.id, { bjPlayerStood: true, bjTurn: 'dealer' });
                        } else {
                            this.patchSession(repliedMessage.id, { bjDealerStood: true });
                        }
                        const s4 = this.imService.findBlackjackSession(repliedMessage.id)!;
                        if (s4.bjPlayerStood && s4.bjDealerStood) {
                            await this.onBothStood(channelId, repliedMessage, s4);
                        } else if (isPlayerTurn) {
                            await this.refreshEphemeralForViewer(channelId, s4, 'player');
                            await this.refreshEphemeralForViewer(
                                channelId,
                                this.imService.findBlackjackSession(repliedMessage.id)!,
                                'dealer',
                            );
                        } else {
                            await this.refreshEphemeralForViewer(channelId, s4, 'dealer');
                        }
                        return;
                    }

                    await this.refreshEphemeralForViewer(channelId, s3, ephemeralViewer);
                } catch (err) {
                    console.error('[xd] Lỗi xử lý nút:', err);
                }
            });
        } catch (error) {
            console.error('❌ Lỗi lệnh `xd`:', error);
            await this.miscService.handleCommandError(ctx);
        }
    }
}
