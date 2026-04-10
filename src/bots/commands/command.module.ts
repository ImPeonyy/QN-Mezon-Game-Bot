import { Module } from '@nestjs/common';
import { CommandService } from '../commands/command.service';
import { KeoBuaBaoCommand } from './keo-bua-bao/keo-bua-bao.command';

@Module({
    providers: [CommandService, KeoBuaBaoCommand],
    exports: [CommandService, KeoBuaBaoCommand],
})
export class CommandModule {}
