// Load .env into process.env BEFORE any other import — AppModule reads
// process.env at module-evaluation time, so this must run first.
import 'dotenv/config';

import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { MicroserviceOptions, Transport } from '@nestjs/microservices';

import { AppModule } from './app.module';

const KAFKA_BROKERS = (process.env.KAFKA_BROKERS ?? 'localhost:9092').split(',');

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  app.useGlobalPipes(
    new ValidationPipe({ transform: true, whitelist: true }),
  );

  // Attach the Kafka consumer to the same process. The consumer group id is what
  // lets us scale horizontally later: add more app instances in the same group
  // and Kafka splits the partitions between them.
  app.connectMicroservice<MicroserviceOptions>({
    transport: Transport.KAFKA,
    options: {
      client: {
        clientId: 'bulk-update-consumer',
        brokers: KAFKA_BROKERS,
      },
      consumer: {
        groupId: 'bulk-update-consumer-group',
      },
    },
  });

  await app.startAllMicroservices();
  await app.listen(parseInt(process.env.PORT ?? '3000', 10));
}

bootstrap();
