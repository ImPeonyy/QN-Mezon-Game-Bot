import { Injectable } from '@nestjs/common';
import { BotCommand, CommandContext } from '../command.interface';
import { MiscService } from '@/modules/misc/misc.service';
import { MezonClientService } from '@libs/mezon-client/mezon-client.service';
import { ButtonComponent, ChannelMessageContent, EButtonMessageStyle, EMessageComponentType } from 'mezon-sdk';
import { getRandomPastelHexColor } from '@/utils';
import { InteractiveMessageService } from '@/libs/interactive-message/interactive-message.service';
import { MessageButtonClickedEvent } from '@/constants';


@Injectable()
export class KeoBuaBaoCommand implements BotCommand {
    name = 'kbb';
    isPublic = true;

    private readonly choiceLabels: Record<'keo' | 'bua' | 'bao', string> = {
        keo: 'Kéo',
        bua: 'Búa',
        bao: 'Bao',
    };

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
        const match = normalized.match(/^\*\S+\s+kbb\s+@(.+)$/i);
        if (!match || !match[1]) {
            return undefined;
        }

        const extractedName = match[1].trim();
        return extractedName.length > 0 ? extractedName : undefined;
    }

    constructor(
        private readonly mezonClientService: MezonClientService,
        private readonly miscService: MiscService,
        private readonly imService: InteractiveMessageService,
    ) {}

    public getRequestMessage(challengerName: string, opponentName: string): ChannelMessageContent {
        const acceptButton: ButtonComponent = {
            id: 'kbb-accept',
            type: EMessageComponentType.BUTTON,
            component: {
                label: 'Chấp nhận',
                style: EButtonMessageStyle.SUCCESS,
            },
        };

        const declineButton: ButtonComponent = {
            id: 'kbb-decline',
            type: EMessageComponentType.BUTTON,
            component: {
                label: 'Từ chối',
                style: EButtonMessageStyle.DANGER,
            },
        };

        return {
            t: `${challengerName} muốn oẳn tù xì với ${opponentName}`,
            components: [{ components: [acceptButton, declineButton] }],
        };
    }

    public getRejectMessage(name: string): ChannelMessageContent {
        return {
            t: `${name} đã từ chối lời mời oẳn tù xì`,
        };
    }

    public getTimeoutMessage(): ChannelMessageContent {
        return {
            t: 'Hết thời gian chờ 5 phút, trận đã tự đóng.',
        };
    }

    private getChoiceFromButton(buttonId: string): 'keo' | 'bua' | 'bao' | null {
        if (buttonId === 'kbb-keo') return 'keo';
        if (buttonId === 'kbb-bua') return 'bua';
        if (buttonId === 'kbb-bao') return 'bao';
        return null;
    }

    private getWinner(
        challengerChoice: 'keo' | 'bua' | 'bao',
        opponentChoice: 'keo' | 'bua' | 'bao',
    ): 'challenger' | 'opponent' | 'draw' {
        if (challengerChoice === opponentChoice) return 'draw';
        if (
            (challengerChoice === 'keo' && opponentChoice === 'bao') ||
            (challengerChoice === 'bao' && opponentChoice === 'bua') ||
            (challengerChoice === 'bua' && opponentChoice === 'keo')
        ) {
            return 'challenger';
        }
        return 'opponent';
    }

    private getResultMessage(
        challengerName: string,
        challengerChoice: 'keo' | 'bua' | 'bao',
        opponentName: string,
        opponentChoice: 'keo' | 'bua' | 'bao',
    ): ChannelMessageContent {
        const result = this.getWinner(challengerChoice, opponentChoice);
        const winnerText =
            result === 'draw'
                ? 'Kết quả: Hòa nhau!'
                : result === 'challenger'
                  ? `Người thắng: ${challengerName}`
                  : `Người thắng: ${opponentName}`;

        return {
            t: `${challengerName} chọn ${this.choiceLabels[challengerChoice]} | ${opponentName} chọn ${this.choiceLabels[opponentChoice]}\n${winnerText}`,
        };
    }

    public getKBBMessage(): ChannelMessageContent {
        const buaButton: ButtonComponent = {
            id: 'kbb-bua',
            type: EMessageComponentType.BUTTON,
            component: {
                label: 'Búa',
                style: EButtonMessageStyle.DANGER,
            },
        };

        const baoButton: ButtonComponent = {
            id: 'kbb-bao',
            type: EMessageComponentType.BUTTON,
            component: {
                label: 'Bao',
                style: EButtonMessageStyle.DANGER,
            },
        };

        const keoButton: ButtonComponent = {
            id: 'kbb-keo',
            type: EMessageComponentType.BUTTON,
            component: {
                label: 'Kéo',
                style: EButtonMessageStyle.SECONDARY,
            },
        };

        const KBBMessage = {
            color: getRandomPastelHexColor(),
            title: '🎰 Kéo Búa Bao 🎰',
            description: `Chọn một hành động để tham gia trò chơi!`,
        }

        const MessageActionRow = { components: [buaButton, baoButton, keoButton] };

        return {
            embed: [KBBMessage],
            components: [MessageActionRow] 
        }
    }

    async execute(ctx: CommandContext) {
        const { event, repliedMessage } = ctx;
        console.log(event);
        
        try {
            const challengerId = event.sender_id;
            const mentionInfo = this.getMentionInfo(event);
            const opponentId = mentionInfo.id;
            const opponentNameFromContent = this.getOpponentNameFromContent(event.content?.t);

            if (!challengerId || !opponentId) {
                await this.mezonClientService.updateMessage(repliedMessage, {
                    t: 'Dùng lệnh theo dạng: *qn kbb @nguoi-choi',
                });
                return;
            }
            const challengerName = this.getDisplayName(event.display_name || event.username, challengerId);
            const opponentName = this.getDisplayName(
                opponentNameFromContent || mentionInfo.name,
                opponentId,
            );

            if (challengerId === opponentId) {
                await this.mezonClientService.updateMessage(repliedMessage, {
                    t: 'Bạn không thể tự thách đấu chính mình.',
                });
                return;
            }

            await this.mezonClientService.updateMessage(
                repliedMessage,
                this.getRequestMessage(challengerName, opponentName),
            );

            const expireTimer = setTimeout(async () => {
                await this.imService.forceClose(challengerId, this.name, this.getTimeoutMessage().t as string);
                await this.imService.forceClose(opponentId, this.name);
            }, 5 * 60 * 1000);

            const session = {
                message: repliedMessage,
                expireTimer,
                type: this.name,
                participants: [challengerId, opponentId],
                challengerId,
                opponentId,
                challengerName,
                opponentName,
                phase: 'request' as const,
                choices: {} as Record<string, 'keo' | 'bua' | 'bao'>,
            };

            await this.imService.register({
                userId: challengerId,
                ...session,
            });

            await this.imService.register({
                userId: opponentId,
                ...session,
            });

            this.mezonClientService.getClient().onMessageButtonClicked(async (mbcEvent: MessageButtonClickedEvent) => {
                const actorId = mbcEvent.user_id || mbcEvent.sender_id;

                if (
                    mbcEvent.channel_id !== repliedMessage.channel.id ||
                    mbcEvent.message_id !== repliedMessage.id ||
                    !actorId
                ) {
                    return;
                }

                const currentSession = this.imService.findByMessage(this.name, repliedMessage.id);
                if (!currentSession) {
                    return;
                }

                const participants = currentSession.participants || [];
                if (!participants.includes(actorId)) {
                    return;
                }

                if (mbcEvent.button_id === 'kbb-accept' || mbcEvent.button_id === 'kbb-decline') {
                    if (currentSession.opponentId !== actorId) {
                        return;
                    }
                }

                if (mbcEvent.button_id === 'kbb-decline') {
                    await this.mezonClientService.updateMessage(
                        repliedMessage,
                        this.getRejectMessage(currentSession.opponentName || this.getDisplayName(undefined, actorId)),
                    );

                    for (const playerId of participants) {
                        await this.imService.forceClose(playerId, this.name);
                    }
                    return;
                }

                if (mbcEvent.button_id === 'kbb-accept') {
                    await this.mezonClientService.updateMessage(repliedMessage, this.getKBBMessage());
                    this.imService.updateByMessage(this.name, repliedMessage.id, { phase: 'playing' });
                    return;
                }

                if (
                    mbcEvent.button_id === 'kbb-bua' ||
                    mbcEvent.button_id === 'kbb-bao' ||
                    mbcEvent.button_id === 'kbb-keo'
                ) {
                    if (currentSession.phase !== 'playing') {
                        return;
                    }

                    const choice = this.getChoiceFromButton(mbcEvent.button_id);
                    if (!choice) {
                        return;
                    }

                    const choices = currentSession.choices || {};
                    if (choices[actorId]) {
                        return;
                    }

                    choices[actorId] = choice;
                    this.imService.updateByMessage(this.name, repliedMessage.id, { choices });

                    const currentChallengerId = currentSession.challengerId;
                    const currentOpponentId = currentSession.opponentId;
                    if (!currentChallengerId || !currentOpponentId) {
                        return;
                    }

                    const challengerChoice = choices[currentChallengerId];
                    const opponentChoice = choices[currentOpponentId];

                    if (!challengerChoice || !opponentChoice) {
                        return;
                    }

                    await this.mezonClientService.updateMessage(
                        repliedMessage,
                        this.getResultMessage(
                            currentSession.challengerName || this.getDisplayName(undefined, currentChallengerId),
                            challengerChoice,
                            currentSession.opponentName || this.getDisplayName(undefined, currentOpponentId),
                            opponentChoice,
                        ),
                    );

                    for (const playerId of participants) {
                        await this.imService.forceClose(playerId, this.name);
                    }
                }
            });
        } catch (error) {
            console.error('❌ Lỗi khi thực hiện lệnh `kbb`:', error);
            await this.miscService.handleCommandError(ctx);
        }
    }
}
