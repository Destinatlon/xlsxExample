import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { MicroserviceOptions, Transport } from '@nestjs/microservices';

import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  // ConfigModule (loaded in AppModule) has already validated env by this point.
  const config = app.get(ConfigService);
  const brokers = config.get<string[]>('kafka.brokers') as string[];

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
        brokers,
      },
      consumer: {
        groupId: 'bulk-update-consumer-group',
      },
    },
  });

  await app.startAllMicroservices();
  await app.listen(config.get<number>('port') as number);
}

bootstrap();
