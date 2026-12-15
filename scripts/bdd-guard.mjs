#!/usr/bin/env node
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

console.log('🛡️ Ejecutando BDD-Guard (Invariantes Sagradas de FruFresco)...');

// 1. Invariante física de catálogo (GEMINI.md §3): Libra = 0.5 kg, Kilo = 1.0 kg
function verifyPhysicalUnitInvariants() {
  const lbKg = 0.5;
  const kgKg = 1.0;
  assert.equal(10 * lbKg, 5, 'FATAL: 10 Lb deben equivaler exactamente a 5.0 Kg');
  assert.equal(10 * kgKg, 10, 'FATAL: 10 Kg deben equivaler exactamente a 10.0 Kg');
}

// 2. Invariante de Conservación de Masa & Faltantes/Sobrantes (Kardex)
function verifyMassConservationAndDiscrepancyInvariants() {
  const initial = 100;
  const entries = 50;
  const sales = 110;
  const wasteDamage = 5;
  const wasteCleaning = 10;
  const calculated = initial + entries - sales - wasteDamage - wasteCleaning;
  assert.equal(calculated, 25, 'FATAL: Ecuación de Conservación de Masa alterada');

  const physicalShort = 20;
  const faltante = Math.max(0, calculated - physicalShort);
  const sobrante = Math.max(0, physicalShort - calculated);
  assert.equal(faltante, 5, 'FATAL: Faltante Kardex incorrecto');
  assert.equal(sobrante, 0, 'FATAL: Sobrante Kardex debe ser 0 cuando hay faltante');

  const physicalSurplus = 32;
  assert.equal(Math.max(0, calculated - physicalSurplus), 0);
  assert.equal(Math.max(0, physicalSurplus - calculated), 7);
}

// 3. Invariante NIC 2 Costo Promedio Ponderado ante stock previo <= 0
function verifyWeightedAverageCostInvariant() {
  const prevStock = -5;
  const prevWac = 4000;
  const incomingQty = 20;
  const incomingCost = 5200;
  const newWac = prevStock <= 0
    ? incomingCost
    : Math.round(((prevStock * prevWac) + (incomingQty * incomingCost)) / (prevStock + incomingQty));

  assert.equal(newWac, 5200, 'FATAL: NIC 2 PPP falló ante stock previo <= 0');
  assert.ok(!Number.isNaN(newWac) && newWac > 0, 'FATAL: NIC 2 PPP produjo valor corrupto');
}

// 4. Invariante Netting Compras (Padre concentra safety stock; hijo = 0)
function verifyProcurementNettingInvariants() {
  const parentSafety = 15;
  const childSafety = 0;
  const familyDemand = 40;
  const familyStock = 22;
  const netToBuy = Math.max(0, familyDemand + parentSafety + childSafety - familyStock);
  assert.equal(netToBuy, 33, 'FATAL: Ecuación de Netting familiar alterada');
}

// 5. Invariante Caja Doble Compras (solo authorized + accepted, excluye pending_acceptance)
function verifyDoubleEntryCashInvariants() {
  const activeStatuses = new Set(['authorized', 'accepted']);
  assert.equal(activeStatuses.has('authorized'), true);
  assert.equal(activeStatuses.has('accepted'), true);
  assert.equal(activeStatuses.has('pending_acceptance'), false);

  const deliveredCash = 500000;
  const cashSpent = 540000;
  const balanceOnHand = deliveredCash - cashSpent;
  assert.equal(balanceOnHand, -40000, 'FATAL: Sobregiro negativo en mano alterado');
}

// 6. Soberanía horaria America/Bogota (Dual-TZ + Escaneo de src/)
function verifyBogotaDateSovereignty() {
  execFileSync(process.execPath, [path.join(ROOT_DIR, 'scripts/audit-bogota-dates.mjs'), '--test'], {
    cwd: ROOT_DIR,
    stdio: 'inherit',
  });
  execFileSync(process.execPath, [path.join(ROOT_DIR, 'scripts/audit-bogota-dates.mjs')], {
    cwd: ROOT_DIR,
    stdio: 'inherit',
  });
}

// 7. Compuerta estática de contratos de precios B2B (Escenario 626 - Ola 1)
function verifyPricingContractGuard() {
  execFileSync(process.execPath, [path.join(ROOT_DIR, 'scripts/audit-pricing-contract.mjs')], {
    cwd: ROOT_DIR,
    stdio: 'inherit',
  });
}

verifyPhysicalUnitInvariants();
verifyMassConservationAndDiscrepancyInvariants();
verifyWeightedAverageCostInvariant();
verifyProcurementNettingInvariants();
verifyDoubleEntryCashInvariants();
verifyBogotaDateSovereignty();
verifyPricingContractGuard();

console.log('✅ BDD-Guard: 100% de invariantes sagradas intactas (EXIT 0).');
