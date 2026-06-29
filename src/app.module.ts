import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { SequelizeModule } from '@nestjs/sequelize';

import { BulkUpdatesModule } from './bulk-updates/bulk-updates.module';
import { BulkUpdateJob } from './bulk-updates/models/bulk-update-job.model';
import { BulkUpdateRow } from './bulk-updates/models/bulk-update-row.model';
import configuration from './config/configuration';
import { validate } from './config/env.validation';
import { Product } from './products/models/product.model';
import { ProductsModule } from './products/products.module';

@Module({
  imports: [
    // Loads and validates env once, globally. `validate` throws at boot on a
    // missing/malformed variable, so misconfiguration fails fast and loud.
    ConfigModule.forRoot({
      isGlobal: true,
      load: [configuration],
      validate,
    }),
    SequelizeModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        dialect: 'postgres',
        host: config.get<string>('database.host'),
        port: config.get<number>('database.port'),
        username: config.get<string>('database.username'),
        password: config.get<string>('database.password'),
        database: config.get<string>('database.name'),
        models: [Product, BulkUpdateJob, BulkUpdateRow],
        // synchronize is fine for a self-contained sample; production would use
        // versioned migrations instead (see README "Out of scope").
        autoLoadModels: true,
        synchronize: true,
        logging: false,
      }),
    }),
    ProductsModule,
    BulkUpdatesModule,
  ],
})
export class AppModule {}
