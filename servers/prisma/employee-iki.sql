BEGIN;
SET LOCAL lock_timeout = '5s';
CREATE TABLE "EmployeeIki" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "name" TEXT NOT NULL,
  "ikiId" TEXT NOT NULL REFERENCES "Iki"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "employeeId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "EmployeeIki_ikiId_employeeId_key" ON "EmployeeIki"("ikiId","employeeId");
CREATE INDEX "EmployeeIki_employeeId_idx" ON "EmployeeIki"("employeeId");
ALTER TABLE "EmployeeIki" ENABLE ROW LEVEL SECURITY;
COMMIT;
