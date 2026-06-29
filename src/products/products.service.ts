import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/sequelize';
import { Sequelize } from 'sequelize-typescript';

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
   * Update a single product by SKU, inside a transaction.
   *
   * Why a transaction for a single-row update? Two reasons:
   *  1. The lookup + update are one logical operation — wrapping them means a
   *     crash mid-update can never leave a half-applied write.
   *  2. `lock: true` takes a row-level lock so two consumer instances handling
   *     the same SKU (different jobs, or a redelivery) serialise instead of
   *     racing on a read-modify-write.
   *
   * Throws NotFoundException if the SKU isn't in the catalogue — this bulk
   * feature only *updates* existing products, it never creates them. The
   * consumer translates that into a per-row FAILED result.
   */
  async updateBySku(update: ProductUpdate): Promise<Product> {
    return this.sequelize.transaction(async (transaction) => {
      const product = await this.productModel.findOne({
        where: { sku: update.sku },
        transaction,
        lock: true,
      });

      if (!product) {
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
