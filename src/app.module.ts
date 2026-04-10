import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AppService } from './app.service';
import { MezonClientModule } from './libs/mezon-client/mezon-client.module';
import { MiscModule } from './modules/misc/misc.module';
import { InteractiveMessageModule } from './libs/interactive-message/interactive-message.module';
import { ListenersModule } from './bots/listeners/listeners.module';

@Module({
    imports: [
        ConfigModule.forRoot({
            isGlobal: true,
        }),
        MezonClientModule,
        MiscModule,
        InteractiveMessageModule,
        ListenersModule,
    ],
    providers: [AppService],
})
export class AppModule {}
