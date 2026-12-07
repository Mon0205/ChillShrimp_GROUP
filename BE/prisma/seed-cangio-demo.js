// Bổ sung dữ liệu mẫu cho trại SHRIMP_CANGIO ("Trại tôm Cần Giờ") để demo, dựa trên khu vực, ao/bể,
// lô giống và tài khoản đang có của trại. Ngày tháng tính lùi từ hôm nay (giờ Việt Nam).
//
//   node prisma/seed-cangio-demo.js              xem trước: chỉ ĐỌC cơ sở dữ liệu, không ghi gì
//   node prisma/seed-cangio-demo.js --rehearse   ghi thử trong một giao dịch rồi HỦY (kiểm tra ràng buộc, không lưu gì)
//   node prisma/seed-cangio-demo.js --apply      ghi thật vào cơ sở dữ liệu trong DATABASE_URL
//
// Script chỉ THÊM MỚI: không sửa, không xóa dữ liệu sẵn có (2 lô, 1 đơn, 1 khách hàng, 4 ao/bể của trại).
// Mọi dòng thêm vào có mã bắt đầu bằng CG- hoặc ghi chú "[DỮ LIỆU MẪU]". Nếu mã CG-LG-… đã có thì dừng (không chạy hai lần).
import 'dotenv/config'
import { randomUUID } from 'node:crypto'
import { parseArgs } from 'node:util'
import { prisma } from '../src/config/prisma.js'
import { createEnvironmentAlerts } from '../src/services/environment/environment-threshold.service.js'

const FARM_CODE = 'SHRIMP_CANGIO'
const PREFIX = 'CG'
const NOTE = '[DỮ LIỆU MẪU] Không phải hồ sơ vận hành thực tế.'
const { values: options } = parseArgs({ options: { apply: { type: 'boolean', default: false }, rehearse: { type: 'boolean', default: false } } })

// ---------- Thời gian (giờ Việt Nam) ----------
const now = new Date()
const vnDay = (offset) => new Date(now.getTime() + 7 * 3600000 + offset * 86400000).toISOString().slice(0, 10)
const at = (offset, time) => new Date(`${vnDay(offset)}T${time}:00+07:00`)
const dateOnly = (offset) => new Date(`${vnDay(offset)}T00:00:00.000Z`)
const hoursAgo = (hours) => new Date(now.getTime() - hours * 3600000 - 60000)
const range = (from, to, step = 1) => (to < from ? [] : Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, i) => from + i * step))
const round = (value, digits = 3) => Number(value.toFixed(digits))
const pad = (value, width) => String(value).padStart(width, '0')
const vnMonth = (date) => new Date(date.getTime() + 7 * 3600000).toISOString().slice(0, 7)
const sum = (rows, pick) => rows.reduce((total, row) => total + pick(row), 0)
const offsetOf = (date) => Math.round((date.getTime() - new Date(`${vnDay(0)}T00:00:00.000Z`).getTime()) / 86400000)

// ---------- Đọc dữ liệu sẵn có của trại ----------
const farm = await prisma.farm.findUnique({ where: { code: FARM_CODE } })
if (!farm) throw new Error(`Không tìm thấy trại ${FARM_CODE}.`)
const farmId = farm.id
const areaRows = await prisma.area.findMany({ where: { farmId } })
const areaByCode = Object.fromEntries(areaRows.map((area) => [area.code, area]))
for (const code of ['KV_A', 'KV_B', 'KV_C']) if (!areaByCode[code]) throw new Error(`Thiếu khu vực ${code} trong trại ${FARM_CODE}.`)
const members = await prisma.farmMember.findMany({ where: { farmId, status: 'active' }, include: { user: { select: { email: true } } } })
const owner = members.find((member) => member.role === 'OWNER')
if (!owner) throw new Error('Trại chưa có chủ trại đang hoạt động.')
const ownerId = owner.userId
const roleOfArea = (role, areaId) => members.find((member) => member.role === role && member.areaId === areaId)?.userId ?? null
const technicianOf = (areaId) => roleOfArea('TECHNICIAN', areaId)
const managerOf = (areaId) => roleOfArea('AREA_MANAGER', areaId)
const workerOf = (tank) => technicianOf(tank.areaId) ?? ownerId
const existingTanks = await prisma.pondTank.findMany({ where: { farmId, deletedAt: null } })
const existingBatches = await prisma.seedBatch.findMany({ where: { tank: { farmId } } })

// ---------- Ao/bể mới (khu A, B, C; các mã A1, A2, A3, B2 đã có) ----------
const newTank = (areaCode, code, name, tankType, volumeM3, status) => {
  const area = areaByCode[areaCode]
  return { id: randomUUID(), farmId, areaId: area.id, code, name, tankType, volumeM3, status, responsibleUserId: technicianOf(area.id), description: NOTE }
}
const tankRows = [
  newTank('KV_A', 'A4', 'Bể ương A4', 'nursery_tank', 600, 'active'),
  newTank('KV_A', 'A5', 'Bể ương A5', 'nursery_tank', 600, 'active'),
  newTank('KV_B', 'B3', 'Bể ương B3', 'nursery_tank', 300, 'active'),
  newTank('KV_B', 'B4', 'Bể ương B4', 'nursery_tank', 300, 'active'),
  newTank('KV_B', 'B5', 'Bể ương B5', 'nursery_tank', 300, 'cleaning'),
  newTank('KV_C', 'C1', 'Ao nuôi C1', 'pond', 1000, 'active'),
  newTank('KV_C', 'C2', 'Ao nuôi C2', 'pond', 1000, 'empty'),
  newTank('KV_C', 'C3', 'Ao nuôi C3', 'pond', 1000, 'cleaning'),
]
const tankByCode = Object.fromEntries([...existingTanks, ...tankRows].map((tank) => [tank.code, tank]))

// ---------- Nhà cung cấp, lô giống mới ----------
const suppliers = [['Giống Cần Giờ An Phát (mẫu)', '0900001001', 'Cần Giờ, TP.HCM'], ['Giống Hòa Bình (mẫu)', '0900001002', 'Sóc Trăng'], ['Thủy sản Minh Hải (mẫu)', '0900001003', 'Cà Mau']]
  .map(([name, phone, address]) => ({ id: randomUUID(), farmId, name, phone, address }))

// [số lô, mã ao/bể, trạng thái, loài, giai đoạn, ngày thả (lùi), ngày kết thúc/hiện tại (lùi), số con thả]
const batchPlans = [
  [1, 'A4', 'active', 'white_leg_shrimp', 'PL12', -20, -1, 600000],
  [2, 'A5', 'active', 'black_tiger_shrimp', 'Tôm giống', -14, -1, 450000],
  [3, 'B3', 'ready_for_sale', 'white_leg_shrimp', 'PL12', -42, -1, 600000],
  [4, 'B4', 'ready_for_sale', 'white_leg_shrimp', 'PL12', -38, -1, 500000],
  [5, 'B5', 'sold', 'white_leg_shrimp', 'PL12', -125, -68, 600000],
  [6, 'B5', 'sold', 'white_leg_shrimp', 'PL12', -66, -30, 560000],
  [7, 'C1', 'active', 'white_leg_shrimp', 'Tôm giống', -32, -1, 700000],
]

// ---------- Đơn bán: lô 5 và 6 đã bán hết; lô 3 đang bán dở; lô 4 chưa có giao dịch ----------
// [mã khách (0-5), số lô, trạng thái, số con, đơn giá, ngày giao (lùi), số con đã giao, tỉ lệ đã thu, ngày thu (lùi)]
const orderPlans = [
  [0, 5, 'completed', 200000, 120, -85, 200000, 1, -84],
  [1, 5, 'completed', 250000, 125, -75, 250000, 1, -74],
  [2, 5, 'completed', 90000, 125, -68, 90000, 1, -67],
  [3, 6, 'completed', 300000, 130, -45, 300000, 1, -44],
  [4, 6, 'delivered', 204000, 135, -30, 204000, 0.6, -29],
  [5, 3, 'partially_delivered', 180000, 140, -10, 100000, 0.3, -9],
  [0, 3, 'confirmed', 100000, 140, null, 0, 0, null],
  [1, 4, 'draft', 120000, 138, null, 0, 0, null],
  [2, 4, 'cancelled', 80000, 138, null, 0, 0, null],
].map(([customerIndex, batchNumber, status, quantity, unitPrice, deliveredDay, deliveredQuantity, paidRate, paidDay], index) =>
  ({ n: index + 1, customerIndex, batchNumber, status, quantity, unitPrice, deliveredDay, deliveredQuantity, paidRate, paidDay }))

const batches = batchPlans.map(([n, tankCode, status, species, developmentStage, startDay, endDay, initial]) => {
  const ofBatch = orderPlans.filter((order) => order.batchNumber === n)
  const delivered = sum(ofBatch, (order) => order.deliveredQuantity)
  const reserved = sum(ofBatch.filter((order) => ['confirmed', 'partially_delivered'].includes(order.status)), (order) => order.quantity - order.deliveredQuantity)
  const survivors = Math.round(initial * 0.9)
  return {
    n, startDay, endDay,
    id: randomUUID(), tankId: tankByCode[tankCode].id, supplierId: suppliers[(n - 1) % suppliers.length].id,
    batchCode: `${PREFIX}-LG-${pad(n, 3)}`, species, developmentStage, initialQuantity: initial,
    currentEstimatedQuantity: status === 'sold' ? 0 : survivors - delivered, reservedQuantity: reserved,
    stockedDate: dateOnly(startDay), expectedSaleDate: dateOnly(status === 'active' ? 7 : status === 'ready_for_sale' ? 2 : endDay),
    status, notes: NOTE, createdAt: at(startDay, '07:00'),
  }
})
const batchOf = (n) => batches.find((batch) => batch.n === n)
for (const batch of batches.filter((item) => item.status === 'sold')) {
  const soldOut = sum(orderPlans.filter((order) => order.batchNumber === batch.n), (order) => order.deliveredQuantity)
  if (soldOut !== Math.round(batch.initialQuantity * 0.9)) throw new Error(`Lô ${batch.batchCode}: tổng đã giao ${soldOut} khác số con còn lại ${Math.round(batch.initialQuantity * 0.9)}.`)
}

// ---------- Các ao/bể có lô đang hoạt động và khoảng thời gian chăm sóc ----------
// Lô sẵn có: lấy ngày thả thật. Lô mới: theo kế hoạch ở trên.
const operating = []
for (const batch of batches) operating.push({ tank: tankRows.find((tank) => tank.id === batch.tankId), from: batch.startDay, to: batch.endDay, batch })
for (const batch of existingBatches.filter((item) => ['active', 'ready_for_sale'].includes(item.status))) {
  operating.push({ tank: existingTanks.find((tank) => tank.id === batch.tankId), from: Math.min(-1, offsetOf(batch.stockedDate)), to: -1, batch })
}
operating.forEach((entry, index) => { entry.i = index })

// ---------- Vật tư ----------
const supplyRows = [
  ['Thức ăn vi hạt số 0', 'feed', 'kg', 150, 125000, 40], ['Thức ăn vi hạt số 1', 'feed', 'kg', 150, 115000, 40],
  ['Artemia dạng hạt', 'feed', 'g', 800, 1200, 500], ['Men vi sinh xử lý nước', 'probiotic', 'g', 1500, 250, 300],
  ['Chế phẩm hỗ trợ tiêu hóa', 'probiotic', 'g', 1000, 350, 200], ['Vitamin C', 'medicine', 'g', 900, 500, 200],
  ['Muối khoáng', 'chemical', 'kg', 100, 18000, 30], ['Khoáng bổ sung', 'chemical', 'kg', 8, 48000, 15],
  ['Dung dịch hiệu chuẩn', 'chemical', 'L', 2, 150000, 4], ['Bộ thử pH', 'other', 'bộ', 1, 220000, 3],
]
const supplies = supplyRows.map(([name, category, unit, quantity, unitPrice, minThreshold]) => ({ id: randomUUID(), farmId, name, category, unit, quantity, unitPrice, minThreshold, description: NOTE }))
const [feed0, feed1, artemia, probiotic] = supplies

// Lượng thức ăn mỗi ngày của một ao/bể (kg): tăng dần theo tuổi lô.
const feedPerDay = (entry, day) => round(1.1 + entry.i * 0.04 + (day - entry.from) * 0.02 + (entry.tank.tankType === 'pond' ? 0.8 : 0), 2)
const feedOf = (entry) => (entry.i % 2 === 0 ? feed0 : feed1)

// ---------- Nhật ký chăm sóc (30 ngày gần nhất) và giao dịch kho (suốt vòng nuôi) ----------
const feedingLogs = [], waterChangeLogs = [], waterLogs = [], treatmentLogs = []
const supplyRequests = [], transactions = []
const usage = [] // [vật tư, số lượng, ngày], dùng để tính nhập kho
for (const entry of operating) {
  const { tank, batch } = entry
  const performer = workerOf(tank)
  const feed = feedOf(entry)
  const logFrom = Math.max(-30, entry.from)
  for (const day of range(logFrom, entry.to)) {
    for (const [meal, time] of ['06:00', '12:00', '18:00'].entries()) {
      const when = at(day, time)
      feedingLogs.push({
        id: randomUUID(), tankId: tank.id, performedBy: performer, supplyId: feed.id, feedName: feed.name,
        amount: round(feedPerDay(entry, day) / 3, 3), unit: feed.unit,
        feedCheckStatus: (day + meal + entry.i + 60) % 13 === 0 ? 'leftover' : 'consumed', feedingTime: when, notes: NOTE, createdAt: when,
      })
    }
    for (const [slot, time] of ['06:00', '16:00'].entries()) {
      const when = at(day, time)
      waterLogs.push({
        id: randomUUID(), tankId: tank.id, recordedBy: performer,
        temperature: round(28.6 + 0.35 * Math.sin(day / 2 + entry.i) + slot * 0.6), ph: round(7.82 + 0.2 * Math.sin(day / 3 + entry.i)),
        salinity: round(28 + 1.5 * Math.sin(day / 4 + entry.i)), dissolvedOxygen: round(6.15 + 0.15 * Math.sin(day + entry.i) - slot * 0.5),
        nh3: 0.01, tan: 0.1, no2: 0.02, nitrate: 1.2, alkalinity: 125, h2s: 0, turbidity: 18, waterLevelM: 1.2,
        measurementDevice: 'Máy đo cầm tay (mẫu)', recordedAt: when, notes: NOTE, createdAt: when,
      })
    }
  }
  if (batch.status !== 'sold') {
    for (const step of range(0, 5)) {
      const when = hoursAgo(step * 3)
      waterLogs.push({
        id: randomUUID(), tankId: tank.id, recordedBy: performer, temperature: round(28.8 + 0.45 * Math.sin(step + entry.i)),
        ph: round(7.9 + 0.14 * Math.sin(step * 1.3 + entry.i)), salinity: 29, dissolvedOxygen: round(6.05 + 0.25 * Math.sin(step * 0.9 + entry.i)),
        measurementDevice: 'Máy đo cầm tay (mẫu)', recordedAt: when, notes: NOTE, createdAt: when,
      })
    }
  }
  for (const day of range(Math.max(-28, entry.from + 2), entry.to - 2, 4)) {
    const when = at(day, '09:00')
    waterChangeLogs.push({ id: randomUUID(), tankId: tank.id, performedBy: performer, waterChangePercentage: 15 + (entry.i % 4) * 5, performedAt: when, notes: `Thay nước theo lịch mô phỏng. ${NOTE}`, createdAt: when })
  }
  for (const day of range(Math.max(-28, entry.from + 3), entry.to - 2, 7)) {
    const when = at(day, '10:00')
    treatmentLogs.push({
      id: randomUUID(), tankId: tank.id, performedBy: performer, supplyId: probiotic.id, productName: probiotic.name, amount: 20 + (entry.i % 4) * 5, unit: probiotic.unit,
      purpose: 'Ghi nhận bổ sung vi sinh trong bộ dữ liệu mẫu; không phải hướng dẫn liều dùng.', performedAt: when, notes: NOTE, createdAt: when,
    })
  }
  // Mỗi tuần kho cấp thức ăn theo yêu cầu của quản lý khu vực (gắn ao/bể) và vi sinh ghi theo lô.
  for (const start of range(entry.from, entry.to, 7)) {
    const end = Math.min(start + 6, entry.to)
    const when = at(end, '19:00')
    const fed = round(sum(range(start, end), (day) => feedPerDay(entry, day)))
    const requestId = randomUUID()
    supplyRequests.push({
      id: requestId, farmId, supplyId: feed.id, areaId: tank.areaId, tankId: tank.id, requestedBy: managerOf(tank.areaId) ?? ownerId,
      quantity: fed, status: 'fulfilled', processedBy: ownerId, processedAt: when, notes: `Cấp vật tư theo kế hoạch chăm sóc mẫu. ${NOTE}`, createdAt: at(start, '08:00'),
    })
    transactions.push({ id: randomUUID(), supplyId: feed.id, supplyRequestId: requestId, createdBy: ownerId, transactionType: 'usage', quantity: fed, unitPrice: feed.unitPrice, transactionDate: when, notes: NOTE, createdAt: when })
    usage.push([feed, fed])
    const grams = (end - start + 1) * (3 + (entry.i % 4))
    transactions.push({ id: randomUUID(), supplyId: probiotic.id, batchId: batch.id, createdBy: ownerId, transactionType: 'usage', quantity: grams, unitPrice: probiotic.unitPrice, transactionDate: when, notes: NOTE, createdAt: when })
    usage.push([probiotic, grams])
  }
}
// Nhập kho một lần trước vòng nuôi đầu tiên: tồn cuối = nhập - đã dùng.
for (const supply of supplies) {
  const used = sum(usage.filter(([item]) => item === supply), ([, quantity]) => quantity)
  transactions.push({ id: randomUUID(), supplyId: supply.id, createdBy: ownerId, transactionType: 'import', quantity: round(supply.quantity + used), unitPrice: supply.unitPrice, transactionDate: at(-130, '08:00'), notes: NOTE, createdAt: at(-130, '08:00') })
}
// Yêu cầu chưa xử lý, bị từ chối, đã hủy.
const a4 = tankByCode.A4, b3 = tankByCode.B3
for (const [supply, quantity, status, tank, requester] of [[feed0, 5, 'pending', a4, technicianOf(a4.areaId)], [feed1, 6, 'pending', b3, technicianOf(b3.areaId)], [artemia, 300, 'rejected', a4, technicianOf(a4.areaId)], [probiotic, 200, 'cancelled', b3, technicianOf(b3.areaId)]]) {
  supplyRequests.push({
    id: randomUUID(), farmId, supplyId: supply.id, areaId: tank.areaId, tankId: tank.id, requestedBy: requester ?? ownerId, quantity, status, notes: NOTE, createdAt: at(-2, '08:00'),
    ...(status === 'pending' ? {} : { processedBy: status === 'cancelled' ? (requester ?? ownerId) : ownerId, processedAt: at(-1, '09:00') }),
    ...(status === 'rejected' ? { rejectionReason: 'Yêu cầu mô phỏng bị từ chối do cần điều chỉnh lượng cấp.' } : {}),
  })
}

// ---------- Cảnh báo: số đo bất thường ở 2 bể mới (đang mở, đang xử lý) và 1 cảnh báo đã xử lý ----------
const latestReading = (tank) => waterLogs.filter((log) => log.tankId === tank.id).sort((a, b) => b.recordedAt - a.recordedAt)[0]
const openReading = latestReading(a4); openReading.dissolvedOxygen = 4.1
const criticalReading = latestReading(tankByCode.A5); criticalReading.dissolvedOxygen = 2.9
const resolvedReading = waterLogs.find((log) => log.tankId === a4.id && +log.recordedAt === +at(-10, '06:00')); resolvedReading.dissolvedOxygen = 4.2

// ---------- Ngưỡng môi trường (trại chưa có ngưỡng nào) ----------
const threshold = (parameterCode, unit, optimal, warning, danger, extra = {}) => ({
  id: randomUUID(), farmId, species: 'all', developmentStage: 'all', tankType: 'all', parameterCode, unit,
  optimalMin: optimal[0], optimalMax: optimal[1], warningMin: warning[0], warningMax: warning[1], dangerMin: danger[0], dangerMax: danger[1],
  effectiveFrom: dateOnly(-130), createdBy: ownerId, approvedBy: ownerId, approvedAt: at(-130, '08:00'), isActive: true, ...extra,
})
const thresholds = [
  threshold('temperature', '°C', [28, 31], [26, 33], [24, 35]), threshold('ph', '', [7.5, 8.5], [7, 9], [6.5, 9.5]),
  threshold('salinity', 'ppt', [26, 32], [23, 35], [20, 38]), threshold('do', 'mg/L', [5, 8], [4.5, 10], [3.5, 12]),
  threshold('nh3', 'mg/L', [0, 0.05], [null, 0.1], [null, 0.2]), threshold('alkalinity', 'mg/L CaCO3', [100, 160], [80, 180], [60, 220]),
  threshold('turbidity', 'NTU', [10, 25], [5, 35], [2, 45], { species: 'white_leg_shrimp', developmentStage: 'PL12', tankType: 'nursery_tank', effectiveFrom: dateOnly(-1), approvedBy: null, approvedAt: null, isActive: false }),
]

// ---------- Kiểm tra mẫu (đếm tay, hình minh họa; không dùng đánh giá độ chính xác AI) ----------
function countImage(count) {
  const shrimp = range(0, count - 1).map((i) => `<path d="M${24 + (i % 6) * 43} ${30 + Math.floor(i / 6) * 40}q18 -12 24 4q-12 14 -24 -4m20 2 7 -5" fill="none" stroke="#246d68" stroke-width="2"/>`).join('')
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="260" viewBox="0 0 300 260"><rect width="300" height="260" fill="#eff8f4"/>${shrimp}<text x="150" y="247" text-anchor="middle" font-family="sans-serif" font-size="12" fill="#2c7466">DEMO · MANUAL COUNT: ${count}</text></svg>`
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`
}
const inspections = [[1, 'A4', 18], [2, 'A5', 22], [7, 'C1', 26]].map(([n, tankCode, count], i) => ({
  id: randomUUID(), batchId: batchOf(n).id, createdBy: workerOf(tankByCode[tankCode]), mediaUrl: countImage(count),
  mediaPublicId: `demo/cangio/${farmId}/manual-count-${i + 1}`, samplingMethod: 'manual', manualCount: count, status: 'completed',
  inspectedAt: at(i - 3, '08:00'), createdAt: at(i - 3, '08:00'), notes: `${NOTE} Hình minh họa đếm tay, chưa chạy mô hình AI; không dùng để đánh giá độ chính xác.`,
}))

// ---------- Khách hàng, đơn bán, giao hàng, thu tiền ----------
const customers = [['Trại Minh Phát (mẫu)', 'Bạc Liêu'], ['Hộ nuôi Thanh Bình (mẫu)', 'Cà Mau'], ['Thủy sản Hòa Thuận (mẫu)', 'Sóc Trăng'], ['Trại Hải An (mẫu)', 'Bạc Liêu'], ['Hộ nuôi Ngọc Mai (mẫu)', 'Cà Mau'], ['Đại lý Nam Việt (mẫu)', 'Sóc Trăng']]
  .map(([name, address], i) => ({ id: randomUUID(), farmId, name, address, phone: `09000011${pad(i, 2)}` }))
const orders = [], orderItems = [], deliveries = [], deliveryItems = [], payments = []
for (const plan of orderPlans) {
  const customer = customers[plan.customerIndex]
  const total = plan.quantity * plan.unitPrice
  const orderId = randomUUID(), itemId = randomUUID()
  const confirmedDay = plan.deliveredDay === null ? -4 : plan.deliveredDay - 3
  const confirmed = !['draft', 'cancelled'].includes(plan.status)
  orders.push({
    id: orderId, farmId, customerId: customer.id, orderCode: `${PREFIX}-DH-${pad(plan.n, 3)}`, status: plan.status, customerName: customer.name, customerPhone: customer.phone,
    deliveryAddress: customer.address, expectedDeliveryDate: dateOnly(plan.deliveredDay ?? 2), totalAmount: total, notes: NOTE, createdBy: ownerId, createdAt: at(confirmedDay - 1, '08:00'),
    ...(confirmed ? { confirmedBy: ownerId, confirmedAt: at(confirmedDay, '08:00') } : {}),
    ...(plan.status === 'cancelled' ? { cancelledBy: ownerId, cancelledAt: at(-4, '09:00'), cancellationReason: 'Đơn bị hủy trong dữ liệu mô phỏng.' } : {}),
  })
  orderItems.push({ id: itemId, orderId, batchId: batchOf(plan.batchNumber).id, quantity: plan.quantity, deliveredQuantity: plan.deliveredQuantity, unitPrice: plan.unitPrice, lineTotal: total })
  if (plan.deliveredQuantity) {
    const deliveryId = randomUUID(), idempotencyKey = randomUUID()
    deliveries.push({ id: deliveryId, orderId, idempotencyKey, notes: NOTE, createdBy: ownerId, createdAt: at(plan.deliveredDay, '09:00'), requestPayload: { idempotencyKey, items: [{ orderItemId: itemId, quantity: plan.deliveredQuantity }], notes: NOTE } })
    deliveryItems.push({ id: randomUUID(), deliveryId, orderItemId: itemId, quantity: plan.deliveredQuantity })
  }
  if (plan.paidRate) {
    const idempotencyKey = randomUUID(), amount = total * plan.paidRate
    payments.push({ id: randomUUID(), orderId, idempotencyKey, amount, method: 'bank_transfer', notes: NOTE, createdBy: ownerId, createdAt: at(plan.paidDay, '10:00'), requestPayload: { idempotencyKey, amount: String(amount), method: 'bank_transfer', notes: NOTE } })
  }
}

// ---------- Kế hoạch ghi (theo thứ tự khóa ngoại) ----------
const plan = [
  ['pondTank', tankRows], ['seedSupplier', suppliers], ['seedBatch', batches.map(({ n, startDay, endDay, ...row }) => row)],
  ['inventorySupply', supplies], ['inventorySupplyRequest', supplyRequests], ['inventoryTransaction', transactions],
  ['feedingLog', feedingLogs], ['waterChangeLog', waterChangeLogs], ['waterParameterLog', waterLogs], ['treatmentLog', treatmentLogs],
  ['environmentThreshold', thresholds], ['aiInspection', inspections],
  ['customer', customers], ['salesOrder', orders], ['salesOrderItem', orderItems], ['salesDelivery', deliveries], ['salesDeliveryItem', deliveryItems], ['salesPayment', payments],
]

async function createAlerts(tx) {
  const raise = async (reading, tank) => {
    const log = await tx.waterParameterLog.findUnique({ where: { id: reading.id } })
    const [alert] = await createEnvironmentAlerts(tx, { farmId, tank, log })
    if (!alert) throw new Error(`Không sinh được cảnh báo cho ${tank.code}.`)
    return alert
  }
  const technicianId = technicianOf(a4.areaId) ?? ownerId
  const open = await raise(openReading, a4)
  await tx.alertNotification.update({ where: { id: open.id }, data: { createdAt: openReading.recordedAt } })
  const critical = await raise(criticalReading, tankByCode.A5)
  await tx.alertNotification.update({ where: { id: critical.id }, data: { createdAt: criticalReading.recordedAt, status: 'in_progress', acceptedAt: now, assignmentVersion: 1, handledBy: technicianId, handledAt: now, handlingNotes: `Đã kiểm tra hệ thống sục khí trong tình huống mô phỏng. ${NOTE}` } })
  const resolved = await raise(resolvedReading, a4)
  const handledAt = at(-10, '08:00')
  await tx.alertNotification.update({ where: { id: resolved.id }, data: { createdAt: resolvedReading.recordedAt, status: 'resolved', assignedAt: resolvedReading.recordedAt, acceptedAt: at(-10, '06:30'), assignmentVersion: 2, handledBy: technicianId, handledAt, handlingNotes: `Đã kiểm tra hệ thống sục khí trong tình huống mô phỏng. ${NOTE}` } })
  await tx.alertAssignmentNotification.updateMany({ where: { alertId: resolved.id }, data: { createdAt: resolvedReading.recordedAt, readAt: handledAt } })
  await tx.alertRead.create({ data: { alertId: resolved.id, userId: ownerId, readAt: handledAt } })
}

// ---------- Kiểm tra trong bộ nhớ và với dữ liệu sẵn có ----------
const problems = []
if (await prisma.seedBatch.count({ where: { batchCode: { startsWith: `${PREFIX}-LG-` } } })) problems.push(`Đã có lô mang mã ${PREFIX}-LG-… (script đã chạy trước đó).`)
if (await prisma.salesOrder.count({ where: { orderCode: { startsWith: `${PREFIX}-DH-` } } })) problems.push(`Đã có đơn mang mã ${PREFIX}-DH-….`)
const takenCodes = tankRows.filter((tank) => existingTanks.some((existing) => existing.code === tank.code)).map((tank) => tank.code)
if (takenCodes.length) problems.push(`Mã ao/bể đã tồn tại trong trại: ${takenCodes.join(', ')}.`)
if (await prisma.inventorySupply.count({ where: { farmId } })) problems.push('Trại đã có vật tư; script này chỉ chạy khi chưa có vật tư.')
if (await prisma.environmentThreshold.count({ where: { farmId } })) problems.push('Trại đã có ngưỡng môi trường; script này chỉ chạy khi chưa có ngưỡng.')
for (const tankCode of ['A4', 'A5', 'B3', 'B4', 'C1']) if (batches.filter((batch) => tankByCode[tankCode].id === batch.tankId && ['active', 'ready_for_sale'].includes(batch.status)).length !== 1) problems.push(`Ao/bể ${tankCode} không có đúng một lô đang mở.`)
for (const supply of supplies) {
  const imported = sum(transactions.filter((tx) => tx.supplyId === supply.id && tx.transactionType === 'import'), (tx) => tx.quantity)
  const used = sum(transactions.filter((tx) => tx.supplyId === supply.id && tx.transactionType === 'usage'), (tx) => tx.quantity)
  if (Math.abs(imported - used - supply.quantity) > 0.01) problems.push(`Tồn kho ${supply.name} không khớp nhập - dùng.`)
}
for (const batch of batches) if (batch.currentEstimatedQuantity - batch.reservedQuantity < 0) problems.push(`Lô ${batch.batchCode} giữ hàng vượt tồn.`)

// ---------- Xem trước ----------
const byMonth = (rows, date, value) => rows.reduce((acc, row) => ({ ...acc, [vnMonth(date(row))]: (acc[vnMonth(date(row))] || 0) + value(row) }), {})
const itemPrice = Object.fromEntries(orderItems.map((item) => [item.id, item.unitPrice]))
const revenueByMonth = byMonth(deliveryItems, (item) => deliveries.find((delivery) => delivery.id === item.deliveryId).createdAt, (item) => item.quantity * itemPrice[item.orderItemId])
const costByMonth = byMonth(transactions.filter((tx) => tx.transactionType === 'usage'), (tx) => tx.transactionDate, (tx) => tx.quantity * tx.unitPrice)
const vnd = (value) => Math.round(value).toLocaleString('vi-VN')

console.log(`Cơ sở dữ liệu: ${new URL(process.env.DATABASE_URL).hostname}`)
console.log(`Trại: ${farm.name} (${FARM_CODE}) · chủ trại: ${owner.user.email}`)
console.log('\nDữ liệu sẵn có (giữ nguyên):', `${existingTanks.length} ao/bể, ${existingBatches.length} lô, các khu ${areaRows.map((area) => area.code).join(', ')}`)
console.log('Thành viên được dùng làm người ghi nhật ký:', members.map((member) => `${member.role}${member.areaId ? ' ' + areaRows.find((area) => area.id === member.areaId)?.code : ''}`).join(' | '))
console.log('\nSố dòng sẽ thêm:')
console.table(Object.fromEntries([...plan.map(([model, rows]) => [model, rows.length]), ['alertNotification', 3]].map(([name, count]) => [name, { 'số dòng': count }])))
console.log('Lô giống mới:')
console.table(batches.map((batch) => ({ mã: batch.batchCode, 'ao/bể': Object.values(tankByCode).find((tank) => tank.id === batch.tankId).code, 'trạng thái': batch.status, 'thả (lùi ngày)': batch.startDay, 'số con thả': batch.initialQuantity, 'tồn ước tính': batch.currentEstimatedQuantity, 'đang giữ': batch.reservedQuantity })))
console.log('Đơn bán mới:')
console.table(orders.map((order, i) => ({ mã: order.orderCode, 'khách': order.customerName, 'trạng thái': order.status, 'số con': orderItems[i].quantity, 'đơn giá': orderItems[i].unitPrice, 'tổng tiền': vnd(order.totalAmount), 'đã giao': orderItems[i].deliveredQuantity })))
const months = [...new Set([...Object.keys(revenueByMonth), ...Object.keys(costByMonth)])].sort()
console.log('Doanh thu và chi phí vật tư theo tháng (dữ liệu mẫu thêm vào, chưa gồm dữ liệu sẵn có):')
console.table(months.map((month) => ({ tháng: month, 'doanh thu': vnd(revenueByMonth[month] || 0), 'chi phí vật tư': vnd(costByMonth[month] || 0), 'lợi nhuận gộp': vnd((revenueByMonth[month] || 0) - (costByMonth[month] || 0)) })))
const totalRevenue = sum(Object.values(revenueByMonth), (v) => v), totalCost = sum(Object.values(costByMonth), (v) => v)
console.log(`Tổng: doanh thu ${vnd(totalRevenue)} đ · chi phí vật tư ${vnd(totalCost)} đ · biên lợi nhuận gộp ${(((totalRevenue - totalCost) / totalRevenue) * 100).toFixed(1)}%`)
console.log('Vật tư dưới mức tối thiểu (để demo cảnh báo kho):', supplies.filter((supply) => supply.quantity < supply.minThreshold).map((supply) => `${supply.name} (${supply.quantity}/${supply.minThreshold} ${supply.unit})`).join('; '))

if (problems.length) {
  console.error(`\nKhông thể tạo:\n- ${problems.join('\n- ')}`)
  process.exitCode = 1
} else if (!options.apply && !options.rehearse) {
  console.log('\nĐây là bản xem trước, chưa ghi gì. Thêm --rehearse để ghi thử rồi hủy, hoặc --apply để ghi thật.')
} else {
  class Rehearsal extends Error {}
  try {
    // Một giao dịch duy nhất: lỗi ở bất kỳ bước nào thì không ghi gì cả.
    await prisma.$transaction(async (tx) => {
      for (const [model, rows] of plan) await tx[model].createMany({ data: rows })
      await createAlerts(tx)
      if (options.rehearse && !options.apply) {
        console.log('\nĐã ghi thử toàn bộ thành công, đang hủy giao dịch (không lưu gì)...')
        throw new Rehearsal()
      }
    }, { maxWait: 30000, timeout: 240000 })
    console.log(`\nĐã thêm dữ liệu mẫu vào trại ${FARM_CODE}.`)
  } catch (error) {
    if (!(error instanceof Rehearsal)) throw error
    console.log('Đã hủy giao dịch thử: cơ sở dữ liệu không thay đổi.')
  }
}
await prisma.$disconnect()
