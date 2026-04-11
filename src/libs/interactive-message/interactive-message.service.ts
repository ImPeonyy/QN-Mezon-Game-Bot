import { Injectable } from '@nestjs/common';
import { InteractiveMessage } from '@/constants';
import { getTextMessage, sameMezonId } from '@/utils';

@Injectable()
export class InteractiveMessageService {
    private activeMessages: Map<number | string, InteractiveMessage[]> = new Map();

    public getUserMessages(userId: number | string): InteractiveMessage[] {
        return this.activeMessages.get(userId) || [];
    }

    public has(userId: number | string, type?: string): boolean {
        const list = this.getUserMessages(userId);
        return type ? list.some((m) => m.type === type) : list.length > 0;
    }

    public get(userId: number | string, type: string): InteractiveMessage | undefined {
        return this.activeMessages.get(userId)?.find((m) => m.type === type);
    }

    public getByMessage(userId: number | string, type: string, messageId: string): InteractiveMessage | undefined {
        return this.activeMessages
            .get(userId)
            ?.find((m) => m.type === type && sameMezonId(m.message.id, messageId));
    }

    public findByMessage(type: string, messageId: string): InteractiveMessage | undefined {
        for (const [, messages] of this.activeMessages) {
            const found = messages.find((m) => m.type === type && sameMezonId(m.message.id, messageId));
            if (found) {
                return found;
            }
        }

        return undefined;
    }

    /** Tìm session Xì Dách theo tin nhắn kênh hoặc tin ephemeral (draw/stand). */
    public findBlackjackSession(messageId: string | undefined | null): InteractiveMessage | undefined {
        if (messageId == null || String(messageId).trim() === '') {
            return undefined;
        }
        for (const [, messages] of this.activeMessages) {
            for (const m of messages) {
                if (m.type !== 'xd') continue;
                if (sameMezonId(m.message.id, messageId)) return m;
                if (sameMezonId(m.bjPlayerEphemeralId, messageId) || sameMezonId(m.bjDealerEphemeralId, messageId)) {
                    return m;
                }
            }
        }
        return undefined;
    }

    /**
     * Fallback khi message_id nút không khớp session: ván xd đang chơi trong kênh, user là player hoặc dealer.
     */
    public findBlackjackPlayingSessionByParticipant(channelId: string, userId: string): InteractiveMessage | undefined {
        const seenMainIds = new Set<string>();
        for (const [, messages] of this.activeMessages) {
            for (const m of messages) {
                if (m.type !== 'xd' || m.bjPhase !== 'playing') continue;
                if (!sameMezonId(m.message.channel?.id, channelId)) continue;
                if (
                    !sameMezonId(userId, m.opponentId) &&
                    !sameMezonId(userId, m.challengerId)
                ) {
                    continue;
                }
                const mainId = String(m.message.id);
                if (seenMainIds.has(mainId)) continue;
                seenMainIds.add(mainId);
                return m;
            }
        }
        return undefined;
    }

    public updateByMessage(type: string, messageId: string, patch: Partial<InteractiveMessage>) {
        for (const [, messages] of this.activeMessages) {
            for (const msg of messages) {
                if (msg.type === type && sameMezonId(msg.message.id, messageId)) {
                    Object.assign(msg, patch);
                }
            }
        }
    }

    public async register(msg: InteractiveMessage) {
        const duplicate = this.has(msg.userId, msg.type);
        if (duplicate) {
            await this.forceClose(msg.userId, msg.type, '🌸 Chúc bạn chơi vui vẻ!');
        }

        this.activeMessages.set(msg.userId, [msg]);
    }

    public async refreshExpireTimer(userId: number | string, type: string, duration: number = 3 * 60 * 1000) {
        const session = this.get(userId, type);
        if (!session) return;

        if (session.expireTimer) clearTimeout(session.expireTimer);

        session.expireTimer = setTimeout(() => {
            this.forceClose(userId, type, '🌸 Chúc bạn chơi vui vẻ!');
        }, duration);
    }

    public async forceClose(userId: number | string, type?: string, reason = '') {
        const list = this.getUserMessages(userId);
        if (list.length === 0) return false;

        const targets = type ? list.filter((m) => m.type === type) : list;

        for (const msg of targets) {
            if (msg.expireTimer) clearTimeout(msg.expireTimer);

            try {
                if (reason !== '') {
                    await msg.message.update(getTextMessage(reason));
                }
            } catch (err) {
                console.error('Error updating message:', err);
            }
        }

        const remaining = type ? list.filter((m) => m.type !== type) : [];
        if (remaining.length > 0) this.activeMessages.set(userId, remaining);
        else this.activeMessages.delete(userId);
        return true;
    }

    public async clearAll(reason = '🌸 Chúc bạn chơi vui vẻ!') {
        for (const [userId] of this.activeMessages) {
            await this.forceClose(userId, undefined, reason);
        }
        this.activeMessages.clear();
    }
}
