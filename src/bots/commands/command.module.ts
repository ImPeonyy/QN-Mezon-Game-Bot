import { Module } from '@nestjs/common';
import { CommandService } from '../commands/command.service';
import { KeoBuaBaoCommand } from './keo-bua-bao/keo-bua-bao.command';
import { SlotsCommand } from './slots/slots.command';
import { BlackJackCommand } from './black-jack/black-jack.command';

@Module({
    providers: [CommandService, KeoBuaBaoCommand, SlotsCommand, BlackJackCommand],
    exports: [CommandService, KeoBuaBaoCommand, SlotsCommand, BlackJackCommand],
})
export class CommandModule {}
