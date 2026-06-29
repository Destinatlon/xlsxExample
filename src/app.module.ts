import { Module } from '@nestjs/common';
import { SequelizeModule } from '@nestjs/sequelize';

import { BulkUpdatesModule } from './bulk-updates/bulk-updates.module';
import { BulkUpdateJob } from './bulk-updates/models/bulk-update-job.model';
import { BulkUpdateRow } from './bulk-updates/models/bulk-update-row.model';
import { Product } from './products/models/product.model';
import { ProductsModule } from './products/products.module';

@Module({
  imports: [
    SequelizeModule.forRoot({
      dialect: 'postgres',
      host: process.env.DB_HOST ?? 'localhost',
      port: parseInt(process.env.DB_PORT ?? '5432', 10),
      username: process.env.DB_USER ?? 'postgres',
      password: process.env.DB_PASSWORD ?? 'postgres',
      database: process.env.DB_NAME ?? 'bulk_update',
      models: [Product, BulkUpdateJob, BulkUpdateRow],
      // synchronize is fine for a self-contained sample; production would use
      // versioned migrations instead (see README "Out of scope").
      autoLoadModels: true,
      synchronize: true,
      logging: false,
    }),
    ProductsModule,
    BulkUpdatesModule,
  ],
})
export class AppModule {}
