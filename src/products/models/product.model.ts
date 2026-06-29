import {
  Column,
  DataType,
  Default,
  Model,
  PrimaryKey,
  Table,
  Unique,
} from 'sequelize-typescript';

@Table({ tableName: 'products', timestamps: true })
export class Product extends Model {
  @PrimaryKey
  @Default(DataType.UUIDV4)
  @Column(DataType.UUID)
  id: string;

  // SKU is the business key the spreadsheet matches on, so it must be unique.
  @Unique
  @Column({ type: DataType.STRING, allowNull: false })
  sku: string;

  @Column({ type: DataType.STRING, allowNull: false })
  name: string;

  // DECIMAL (not float) for money — we never want binary rounding error on price.
  @Column({ type: DataType.DECIMAL(12, 2), allowNull: false })
  price: number;

  @Column({ type: DataType.INTEGER, allowNull: false })
  quantity: number;

  @Column({ type: DataType.STRING, allowNull: false })
  unit: string;
}
