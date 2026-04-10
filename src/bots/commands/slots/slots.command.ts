import { Injectable } from '@nestjs/common';
import { BotCommand, CommandContext } from '../command.interface';
import { MessageButtonClickedEvent } from '@/constants';
import { MezonClientService } from '@libs/mezon-client/mezon-client.service';
import { MiscService } from '@/modules/misc/misc.service';
import {
    ButtonComponent,
    ChannelMessageContent,
    EButtonMessageStyle,
    EMessageComponentType,
    IMessageActionRow,
} from 'mezon-sdk';
import { getEmbedLoadingMessage, getRandomPastelHexColor } from '@/utils';

@Injectable()
export class SlotsCommand implements BotCommand {
    name = 'slots';
    isPublic = true;

    private readonly slotImageUrl =
        'https://res.cloudinary.com/do2rk0jz8/image/upload/v1775840053/jobfair-slots_ytdxsv.png';
    private readonly slotPositionUrl =
        'https://res.cloudinary.com/do2rk0jz8/raw/upload/v1775840128/jobfair-slots_cjssz1.json';

    private readonly slotItems = ['1.png', '2.png', '3.png', '4.png', '5.png', '7.png'];

    private readonly jackpotByItem: Record<string, { label: string; rate: number }> = {
        '7.png': { label: 'túi', rate: 0 },
        '2.png': { label: 'móc khoá', rate: 5 },
        '3.png': { label: 'quạt', rate: 2 },
        '5.png': { label: 'áo', rate: 1 },
    };

    constructor(
        private readonly mcService: MezonClientService,
        private readonly miscService: MiscService,
    ) {}

    private getWeightedRandomIndex(weights: number[]): number {
        const totalWeight = weights.reduce((sum, value) => sum + value, 0);
        const randomValue = Math.random() * totalWeight;

        let cumulative = 0;
        for (let i = 0; i < weights.length; i++) {
            cumulative += weights[i];
            if (randomValue <= cumulative) {
                return i;
            }
        }

        return weights.length - 1;
    }

    /** Chọn `count` frame khác nhau (không lặp), dùng cho màn hình init và nhánh không trúng. */
    private pickDistinctSlotItems(count: number): string[] {
        const pool = [...this.slotItems];
        for (let i = pool.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [pool[i], pool[j]] = [pool[j], pool[i]];
        }
        return pool.slice(0, Math.min(count, pool.length));
    }

    private buildInitPool(): string[][] {
        const three = this.pickDistinctSlotItems(3);
        return three.map((item) => [...this.slotItems, item]);
    }

    private spinSlots(): { results: string[][]; message: string } {
        const jackpotEntries = Object.entries(this.jackpotByItem);
        const jackpotWeights = jackpotEntries.map(([, value]) => value.rate);
        const totalJackpotRate = jackpotWeights.reduce((sum, value) => sum + value, 0);
        const failRate = Math.max(100 - totalJackpotRate, 1);
        const roll = Math.random() * (totalJackpotRate + failRate);

        if (roll <= totalJackpotRate) {
            const jackpotIndex = this.getWeightedRandomIndex(jackpotWeights);
            const [winningItem, winningMeta] = jackpotEntries[jackpotIndex];
            const jackpotResults = Array.from({ length: 3 }, () => [...this.slotItems, winningItem]);

            return {
                results: jackpotResults,
                message: `🎉 Bạn trúng ${winningMeta.label}!`,
            };
        }

        const threeDistinct = this.pickDistinctSlotItems(3);
        const randomResults = threeDistinct.map((item) => [...this.slotItems, item]);

        return {
            results: randomResults,
            message: '🌸 Chúc bạn may mắn lần sau!',
        };
    }

    private getButtons(): IMessageActionRow {
        const spinButton: ButtonComponent = {
            id: 'slots-spin',
            type: EMessageComponentType.BUTTON,
            component: {
                label: 'Quay',
                style: EButtonMessageStyle.PRIMARY,
            },
        };

        const cancelButton: ButtonComponent = {
            id: 'slots-cancel',
            type: EMessageComponentType.BUTTON,
            component: {
                label: 'Đóng',
                style: EButtonMessageStyle.DANGER,
            },
        };

        return {
            components: [spinButton, cancelButton],
        };
    }

    private getSlotsMessage(
        results: string[][],
        notiMessage: string,
        options?: { isLoading?: boolean; repeat?: number; duration?: number },
    ): ChannelMessageContent {
        const isLoading = options?.isLoading ?? false;
        const repeat = options?.repeat ?? 2;
        const duration = options?.duration ?? 0.35;

        return {
            embed: [
                {
                    color: getRandomPastelHexColor(),
                    title: '🎰 Slots Săn Quà 🎰',
                    description: 'Quay để săn quà: túi, áo, quạt, móc khoá.',
                    fields: [
                        {
                            name: '',
                            value: '',
                            inputs: {
                                id: 'slots',
                                type: EMessageComponentType.ANIMATION,
                                component: {
                                    url_image: this.slotImageUrl,
                                    url_position: this.slotPositionUrl,
                                    pool: results,
                                    repeat: repeat,
                                    duration: duration,
                                },
                            },
                        },
                        {
                            name: notiMessage,
                            value: '',
                        },
                    ],
                },
            ],
            components: isLoading ? [] : [this.getButtons()],
        };
    }

    async execute(ctx: CommandContext): Promise<void> {
        const { repliedMessage, event } = ctx;

        try {
            await this.mcService.updateMessage(
                repliedMessage,
                this.getSlotsMessage(this.buildInitPool(), 'Nhấn nút Quay để bắt đầu!'),
            );

            let spinning = false;
            this.mcService.getClient().onMessageButtonClicked(async (mbcEvent: MessageButtonClickedEvent) => {
                if (
                    mbcEvent.channel_id !== repliedMessage.channel.id ||
                    mbcEvent.message_id !== repliedMessage.id ||
                    mbcEvent.user_id !== event.sender_id
                ) {
                    return;
                }

                if (mbcEvent.button_id === 'slots-cancel') {
                    await this.mcService.updateMessage(repliedMessage, { t: 'Đã đóng lệnh slots.' });
                    return;
                }

                if (mbcEvent.button_id !== 'slots-spin' || spinning) {
                    return;
                }

                spinning = true;
                try {
                    await this.miscService.waitForTimeout(1000);
                    await this.mcService.updateMessage(repliedMessage, getEmbedLoadingMessage('🎰 Slots Săn Quà 🎰'));
                    await this.miscService.waitForTimeout(1000);

                    const spinResult = this.spinSlots();
                    await this.miscService.waitForTimeout(1000);
                    await this.mcService.updateMessage(
                        repliedMessage,
                        this.getSlotsMessage(spinResult.results, spinResult.message, {
                            repeat: 2,
                            duration: 0.5,
                        }),
                    );
                } finally {
                    spinning = false;
                }
            });
        } catch (error) {
            console.error('❌ Lỗi khi thực hiện lệnh `slots`:', error);
            await this.miscService.handleCommandError(ctx);
        }
    }
}
