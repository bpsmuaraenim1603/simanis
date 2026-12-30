BEGIN;
SET LOCAL lock_timeout = '5s';
-- CreateTable
CREATE TABLE "Iku" (
    "id" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "objective" TEXT NOT NULL,
    "outcome" TEXT NOT NULL,
    "target" DOUBLE PRECISION NOT NULL,
    "createdBy" TEXT NOT NULL,

    CONSTRAINT "Iku_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Iki" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "ikuId" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,

    CONSTRAINT "Iki_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ActivityIki" (
    "activityId" TEXT NOT NULL,
    "ikiId" TEXT NOT NULL,

    CONSTRAINT "ActivityIki_pkey" PRIMARY KEY ("activityId")
);

-- CreateIndex
CREATE UNIQUE INDEX "Iku_year_code_key" ON "Iku"("year", "code");

-- CreateIndex
CREATE INDEX "Iki_teamId_idx" ON "Iki"("teamId");

-- CreateIndex
CREATE UNIQUE INDEX "Iki_ikuId_teamId_name_key" ON "Iki"("ikuId", "teamId", "name");

-- CreateIndex
CREATE INDEX "ActivityIki_ikiId_idx" ON "ActivityIki"("ikiId");

-- AddForeignKey
ALTER TABLE "Iki" ADD CONSTRAINT "Iki_ikuId_fkey" FOREIGN KEY ("ikuId") REFERENCES "Iku"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Iki" ADD CONSTRAINT "Iki_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "SurveyActivity"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityIki" ADD CONSTRAINT "ActivityIki_activityId_fkey" FOREIGN KEY ("activityId") REFERENCES "SubSurveyActivity"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityIki" ADD CONSTRAINT "ActivityIki_ikiId_fkey" FOREIGN KEY ("ikiId") REFERENCES "Iki"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Iku" ADD CONSTRAINT "Iku_target_check" CHECK ("target" BETWEEN 0 AND 100);
ALTER TABLE "Iku" ADD CONSTRAINT "Iku_year_check" CHECK ("year" BETWEEN 1900 AND 9999);
-- Only the SIMANIS database owner needs direct access. No public API policies.
ALTER TABLE "Iku" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Iki" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ActivityIki" ENABLE ROW LEVEL SECURITY;
COMMIT;