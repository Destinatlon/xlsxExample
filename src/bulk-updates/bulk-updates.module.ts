import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ClientsModule, Transport } from '@nestjs/microservices';
import { SequelizeModule } from '@nestjs/sequelize';

import { ProductsModule } from '../products/products.module';
import { BulkUpdatesConsumer } from './bulk-updates.consumer';
import { BulkUpdatesController } from './bulk-updates.controller';
import { BulkUpdatesService } from './bulk-updates.service';
import { BulkUpdateJob } from './models/bulk-update-job.model';
import { BulkUpdateRow } from './models/bulk-update-row.model';
import { KAFKA_CLIENT } from './types/bulk-update.types';

@Module({
  imports: [
    SequelizeModule.forFeature([BulkUpdateJob, BulkUpdateRow]),
    ProductsModule,
    // The producer side. The consumer side is wired as a microservice in main.ts.
    // registerAsync pulls brokers from the validated config rather than reading
    // process.env at module-load time.
    ClientsModule.registerAsync([
      {
        name: KAFKA_CLIENT,
        inject: [ConfigService],
        useFactory: (config: ConfigService) => ({
          transport: Transport.KAFKA,
          options: {
            client: {
              clientId: 'bulk-update-producer',
              brokers: config.get<string[]>('kafka.brokers') as string[],
            },
            producer: {
              // Surface broker errors as failed emits instead of retrying forever
              // inside the producer and hiding the problem from the request.
              allowAutoTopicCreation: true,
            },
          },
        }),
      },
    ]),
  ],
  // Both the HTTP controller and the Kafka consumer are registered as
  // controllers — Nest treats an @EventPattern handler as a controller.
  controllers: [BulkUpdatesController, BulkUpdatesConsumer],
  providers: [BulkUpdatesService],
})
export class BulkUpdatesModule {}
