CREATE TABLE "chat_turns" (
    "id" UUID NOT NULL,
    "farm_id" UUID NOT NULL,
    "user_id" TEXT NOT NULL,
    "question" TEXT NOT NULL,
    "answer" TEXT NOT NULL,
    "input_tokens" INTEGER,
    "output_tokens" INTEGER,
    "usage_reported" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "chat_turns_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "chat_turns_farm_id_fkey" FOREIGN KEY ("farm_id") REFERENCES "farms"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "chat_turns_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "chat_turns_farm_id_user_id_created_at_id_idx"
ON "chat_turns" ("farm_id", "user_id", "created_at" DESC, "id" DESC);

CREATE INDEX "chat_turns_user_id_idx" ON "chat_turns" ("user_id");
