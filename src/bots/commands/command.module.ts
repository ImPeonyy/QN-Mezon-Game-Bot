import { Module } from '@nestjs/common';
import { CommandService } from '../commands/command.service';
import { KeoBuaBaoCommand } from './keo-bua-bao/keo-bua-bao.command';
import { SlotsCommand } from './slots/slots.command';

@Module({
    providers: [CommandService, KeoBuaBaoCommand, SlotsCommand],
    exports: [CommandService, KeoBuaBaoCommand, SlotsCommand],
})
export class CommandModule {}
