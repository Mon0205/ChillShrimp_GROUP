-- AlterTable
ALTER TABLE "ponds_tanks" ADD COLUMN     "maintenance_policy" JSONB;

-- AlterTable
ALTER TABLE "feeding_logs" ADD COLUMN     "batch_id" UUID;

-- AlterTable
ALTER TABLE "water_change_logs" ADD COLUMN     "batch_id" UUID;

-- AlterTable
ALTER TABLE "water_parameter_logs" ADD COLUMN     "batch_id" UUID;

-- AlterTable
ALTER TABLE "treatment_logs" ADD COLUMN     "batch_id" UUID;

-- AlterTable
ALTER TABLE "seed_batches" ADD COLUMN "review_request" JSONB,
ADD COLUMN "end_reason" TEXT,
ADD COLUMN     "ended_at" TIMESTAMPTZ(6),
ADD COLUMN     "ended_by" TEXT;

-- CreateTable
CREATE TABLE "PondMaintenance" (
    "id" UUID NOT NULL,
    "tankId" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "assignee" TEXT,
    "cost" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "checklist" JSONB,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMPTZ(6),

    CONSTRAINT "PondMaintenance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SalesInvoice" (
    "id" UUID NOT NULL,
    "deliveryId" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "snapshot" JSONB NOT NULL,
    "issuedAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SalesInvoice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FarmBillingSetting" (
    "farmId" UUID NOT NULL,
    "settings" JSONB NOT NULL,

    CONSTRAINT "FarmBillingSetting_pkey" PRIMARY KEY ("farmId")
);

-- CreateTable
CREATE TABLE "AuditLog" (
    "id" UUID NOT NULL,
    "farmId" UUID NOT NULL,
    "actorId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "entityId" UUID NOT NULL,
    "details" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PondMaintenance_tankId_createdAt_idx" ON "PondMaintenance"("tankId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "SalesInvoice_code_key" ON "SalesInvoice"("code");

-- CreateIndex
CREATE INDEX "SalesInvoice_deliveryId_idx" ON "SalesInvoice"("deliveryId");

-- CreateIndex
CREATE INDEX "AuditLog_farmId_createdAt_idx" ON "AuditLog"("farmId", "createdAt");

-- CreateIndex
CREATE INDEX "feeding_logs_batch_id_idx" ON "feeding_logs"("batch_id");

-- CreateIndex
CREATE INDEX "water_change_logs_batch_id_idx" ON "water_change_logs"("batch_id");

-- CreateIndex
CREATE INDEX "water_parameter_logs_batch_id_idx" ON "water_parameter_logs"("batch_id");

-- CreateIndex
CREATE INDEX "treatment_logs_batch_id_idx" ON "treatment_logs"("batch_id");

-- AddForeignKey
ALTER TABLE "feeding_logs" ADD CONSTRAINT "feeding_logs_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "seed_batches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "water_change_logs" ADD CONSTRAINT "water_change_logs_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "seed_batches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "water_parameter_logs" ADD CONSTRAINT "water_parameter_logs_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "seed_batches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "treatment_logs" ADD CONSTRAINT "treatment_logs_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "seed_batches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PondMaintenance" ADD CONSTRAINT "PondMaintenance_tankId_fkey" FOREIGN KEY ("tankId") REFERENCES "ponds_tanks"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalesInvoice" ADD CONSTRAINT "SalesInvoice_deliveryId_fkey" FOREIGN KEY ("deliveryId") REFERENCES "sales_deliveries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE supply_requests ADD COLUMN maintenance_id uuid REFERENCES "PondMaintenance"(id) ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX supply_requests_maintenance_id_idx ON supply_requests(maintenance_id);
CREATE UNIQUE INDEX invoice_open_delivery ON "SalesInvoice" ("deliveryId") WHERE status <> 'cancelled';
CREATE UNIQUE INDEX active_tank_job ON "PondMaintenance" ("tankId") WHERE status NOT IN ('completed','cancelled');

-- Preserve unknown historical closing dates. Only the last actual delivery proves a sold date.
UPDATE seed_batches b SET ended_at = d.closed
FROM (SELECT i.batch_id, max(s.created_at) closed FROM sales_delivery_items l
 JOIN sales_deliveries s ON s.id=l.delivery_id JOIN sales_order_items i ON i.id=l.order_item_id
 GROUP BY i.batch_id) d WHERE b.id=d.batch_id AND b.status='sold'
 AND b.current_estimated_quantity=0 AND d.closed >= b.stocked_date::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh';

CREATE FUNCTION close_pond_batch() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.status <> NEW.status AND NEW.status IN ('sold','failed','cancelled') THEN
   NEW.ended_at := clock_timestamp();
   NEW.review_request := NULL;
   IF NEW.ended_by IS NOT NULL THEN
     INSERT INTO "AuditLog"(id,"farmId","actorId",role,action,"entityId",details)
       SELECT gen_random_uuid(),p.farm_id,NEW.ended_by,COALESCE(upper(m.role::text),'OWNER'),
              'batch.' || NEW.status,NEW.id,
              jsonb_build_object('code',NEW.batch_code,'reason',NEW.end_reason,'quantity',NEW.current_estimated_quantity)
       FROM ponds_tanks p LEFT JOIN farm_members m ON m.farm_id=p.farm_id AND m.user_id=NEW.ended_by
       WHERE p.id=NEW.tank_id;
   END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER close_batch BEFORE UPDATE OF status ON seed_batches FOR EACH ROW EXECUTE FUNCTION close_pond_batch();

CREATE FUNCTION pond_batch_at(tank uuid, moment timestamptz) RETURNS uuid LANGUAGE sql STABLE AS $$
 SELECT CASE WHEN count(*)=1 AND bool_and(status IN ('active','ready_for_sale') OR ended_at IS NOT NULL)
 THEN (array_agg(id))[1] END FROM seed_batches
 WHERE tank_id=tank AND stocked_date <= (moment AT TIME ZONE 'Asia/Ho_Chi_Minh')::date
 AND (ended_at IS NULL OR ended_at >= moment)
 AND (ended_at IS NOT NULL OR status IN ('active','ready_for_sale') OR updated_at >= moment)
$$;
CREATE FUNCTION classify_pond_log() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 NEW.batch_id := pond_batch_at(NEW.tank_id,(to_jsonb(NEW)->>TG_ARGV[0])::timestamptz);
 RETURN NEW;
END $$;
UPDATE feeding_logs SET batch_id=pond_batch_at(tank_id,feeding_time);
CREATE TRIGGER classify_log BEFORE INSERT OR UPDATE OF tank_id,feeding_time ON feeding_logs
 FOR EACH ROW EXECUTE FUNCTION classify_pond_log('feeding_time');
UPDATE water_change_logs SET batch_id=pond_batch_at(tank_id,performed_at);
CREATE TRIGGER classify_log BEFORE INSERT OR UPDATE OF tank_id,performed_at ON water_change_logs
 FOR EACH ROW EXECUTE FUNCTION classify_pond_log('performed_at');

-- A stock issue for maintenance is never a batch input.
UPDATE inventory_transactions t SET batch_id=pond_batch_at(r.tank_id,t.transaction_date)
FROM supply_requests r WHERE t.supply_request_id=r.id AND t.batch_id IS NULL
AND t.transaction_type='usage' AND r.maintenance_id IS NULL AND r.tank_id IS NOT NULL;
CREATE FUNCTION classify_pond_usage() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.transaction_type='usage' AND NEW.batch_id IS NULL AND NEW.supply_request_id IS NOT NULL THEN
   SELECT pond_batch_at(r.tank_id,NEW.transaction_date) INTO NEW.batch_id
   FROM supply_requests r WHERE r.id=NEW.supply_request_id AND r.maintenance_id IS NULL;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER classify_usage BEFORE INSERT ON inventory_transactions
 FOR EACH ROW EXECUTE FUNCTION classify_pond_usage();
UPDATE water_parameter_logs SET batch_id=pond_batch_at(tank_id,recorded_at);
CREATE TRIGGER classify_log BEFORE INSERT OR UPDATE OF tank_id,recorded_at ON water_parameter_logs
 FOR EACH ROW EXECUTE FUNCTION classify_pond_log('recorded_at');
UPDATE treatment_logs SET batch_id=pond_batch_at(tank_id,performed_at);
CREATE TRIGGER classify_log BEFORE INSERT OR UPDATE OF tank_id,performed_at ON treatment_logs
 FOR EACH ROW EXECUTE FUNCTION classify_pond_log('performed_at');
