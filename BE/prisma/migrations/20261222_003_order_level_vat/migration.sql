ALTER TABLE "sales_orders" ADD COLUMN "vat_rate" VARCHAR(5);
ALTER TABLE "sales_delivery_items" ADD COLUMN "vat_amount" DECIMAL(18,2);

