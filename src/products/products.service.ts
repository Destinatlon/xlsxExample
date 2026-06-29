import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/sequelize';
import { Sequelize } from 'sequelize-typescript';

import { BulkUpdateMode } from '../bulk-updates/types/bulk-update.types';
import { Product } from './models/product.model';

export interface ProductUpdate {
  sku: string;
  name: string;
  price: number;
  quantity: number;
  unit: string;
}

@Injectable()
export class ProductsService {
  constructor(
    @InjectModel(Product) private readonly productModel: typeof Product,
    // We inject the Sequelize instance so the service can own its own
    // transaction boundary. The consumer stays thin and doesn't deal with txns.
    private readonly sequelize: Sequelize,
  ) {}

  /**
   * Apply a single row to the catalogue by SKU, inside a transaction.
   *
   * Why a transaction for a single-row write? Two reasons:
   *  1. The lookup + write are one logical operation — wrapping them means a
   *     crash mid-write can never leave a half-applied row.
   *  2. `lock: true` takes a row-level lock so two consumers handling the same
   *     SKU (a redelivery, or two rows touching one SKU) serialise instead of
   *     racing on a read-modify-write.
   *
   * Mode controls the missing-SKU behaviour:
   *  - UPDATE (default): throw NotFoundException — this run only updates existing
   *    products. The consumer turns that into a per-row FAILED result.
   *  - UPSERT: create the product instead. Because we key Kafka messages by SKU,
   *    all rows for one new SKU land on the same partition and are processed in
   *    order, so the create-then-update sequence can't race with itself.
   */
  async applyBySku(
    update: ProductUpdate,
    mode: BulkUpdateMode = BulkUpdateMode.UPDATE,
  ): Promise<Product> {
    return this.sequelize.transaction(async (transaction) => {
      const product = await this.productModel.findOne({
        where: { sku: update.sku },
        transaction,
        lock: true,
      });

      if (!product) {
        if (mode === BulkUpdateMode.UPSERT) {
          return this.productModel.create(
            { ...update },
            { transaction },
          );
        }
        throw new NotFoundException(
          `Product with sku "${update.sku}" not found`,
        );
      }

      product.name = update.name;
      product.price = update.price;
      product.quantity = update.quantity;
      product.unit = update.unit;

      await product.save({ transaction });
      return product;
    });
  }
}
