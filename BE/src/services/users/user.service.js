import { providerOutage } from '../../utils/auth-provider-message.js'
import crypto from 'node:crypto'
import { prisma } from '../../config/prisma.js'
import { neonAuth } from '../../config/neon-auth.js'
import { createHttpError } from '../../utils/http.js'
import { assertInvitationEmailAvailable, sendInvitationEmail } from '../notifications/email.service.js'
import { normalizePhone } from '../../utils/phone.validation.js'
import { isAcceptablePassword, PASSWORD_RULE_MESSAGE } from '../../utils/password.validation.js'
import { loadMembership } from './membership.service.js'
import { isSystemAdmin } from '../auth/account-access.service.js'
import { optionalText } from '../../utils/text-input.js'
import { pendingInvitation } from '../../utils/invitation-pending.js'
import { publishAlertEvents } from '../../realtime/alert-events.js'

function assertCanManageMember(membership, target, farmId) {
  if (membership.status !== 'active' || membership.farmId !== farmId) throw createHttpError(403, 'Bạn không có quyền quản lý thành viên của trại này.')
  const allowed = membership.role === 'OWNER'
    || (membership.role === 'FARM_MANAGER' && target.role !== 'OWNER')
    || (membership.role === 'AREA_MANAGER' && membership.areaId && target.role === 'TECHNICIAN' && target.areaId === membership.areaId)
  if (!allowed) throw createHttpError(403, 'Bạn không có quyền quản lý thành viên có chức vụ hoặc phạm vi này.')
}

function writableFarm(actor, membership) {
  return { status: 'active', ...(isSystemAdmin(actor) ? {} : { members: { some: { userId: actor.id, status: 'active', role: membership.role, areaId: membership.areaId } } }) }
}

function memberUpdateWhere(actor, membership, target) {
  // Recheck target scope and actor privileges in the write, not only the earlier read.
  return { farmId_userId: { farmId: target.farmId, userId: target.userId }, role: target.role, areaId: target.areaId, farm: writableFarm(actor, membership) }
}

// Stopping an area needs it to be empty of active members, so bringing a member back into a stopped area
// would leave an "inactive" area with someone working in it. The area has to be switched back on first.
async function assertAreaActive(farmId, areaId) {
  if (!areaId) return
  const area = await prisma.area.findFirst({ where: { id: areaId, farmId, status: 'active' }, select: { id: true } })
  if (!area) throw createHttpError(409, 'Khu vực đã ngừng hoạt động. Hãy kích hoạt lại khu vực trước.')
}

// Tanks are handed to technicians; alerts to technicians and area managers. When someone stops, changes role or
// changes area they can no longer do that work, so what was handed to them has to go back to "nobody yet".
// Otherwise a tank keeps naming someone who left, and an open alert waits on a person nobody else may take it from.
const ALERT_ROLES = ['TECHNICIAN', 'AREA_MANAGER']
function dutiesToRelease(before, after) {
  const stopped = after.status !== 'active'
  const moved = after.role !== before.role || after.areaId !== before.areaId
  // Switching someone back on, or editing their name, hands nothing back and takes nothing away.
  if (!stopped && !moved) return { tanks: false, alerts: false }
  return {
    tanks: stopped || after.role !== 'TECHNICIAN' || after.areaId !== before.areaId,
    alerts: stopped || !ALERT_ROLES.includes(after.role) || after.areaId !== before.areaId,
  }
}

// Runs in the same transaction as the membership change, so either everything changes or nothing does.
// Alerts are locked first, the order the alert screens lock in, so the two cannot wait on each other.
// Returns the alerts that moved, for the realtime message sent after the commit.
async function releaseDuties(tx, { farmId, userId, tanks, alerts }) {
  let moved = []
  if (alerts) {
    const open = await tx.$queryRaw`
      SELECT id FROM alerts_notifications
      WHERE farm_id = ${farmId}::uuid AND responsible_user_id = ${userId} AND status IN ('open', 'in_progress')
      FOR UPDATE`
    moved = open.map((row) => row.id)
    if (moved.length) {
      // Status and handling notes stay: whoever takes the alert over sees what was already done.
      await tx.alertNotification.updateMany({
        where: { id: { in: moved } },
        data: { responsibleUserId: null, assignedBy: null, assignedAt: null, acceptedAt: null, assignmentVersion: { increment: 1 } },
      })
    }
  }
  if (tanks) await tx.pondTank.updateMany({ where: { farmId, responsibleUserId: userId }, data: { responsibleUserId: null } })
  return moved
}

function announceReleasedAlerts(farmId, alertIds) {
  void publishAlertEvents(alertIds.map((alertId) => ({ event: 'alert:updated', farmId, alertId })))
}

function rethrowMembershipChange(error) {
  if (error.code === 'P2025') throw createHttpError(409, 'Quyền hoặc phạm vi thành viên vừa thay đổi. Vui lòng tải lại.')
  throw error
}
export async function listUsers({ filters = {}, membership }) {
  const members = await prisma.farmMember.findMany({
    where: { farmId: filters.farmId, ...(membership.role === 'AREA_MANAGER' ? { areaId: membership.areaId } : {}) },
    select: {
      role: true,
      status: true,
      createdAt: true,
      area: { select: { id: true, code: true, name: true } },
      user: { select: { id: true, email: true, displayName: true, phone: true } },
    },
    orderBy: { createdAt: 'asc' },
  })
  return members.map(({ user, ...membership }) => ({ ...user, ...membership }))
}

export async function getProfile({ actor }) {
  const user = await prisma.user.findUnique({
    where: { id: actor.id },
    select: {
      id: true,
      email: true,
      displayName: true,
      phone: true,
      memberships: {
        select: {
          role: true,
          status: true,
          farm: { select: { id: true, code: true, name: true } },
          area: { select: { id: true, code: true, name: true } },
        },
        orderBy: { createdAt: 'asc' },
      },
    },
  })
  if (!user) throw createHttpError(404, 'Không tìm thấy thông tin người dùng.')
  return user
}

// An invitation into a farm or area that has been stopped cannot be accepted: it would make a login and a membership
// nobody can use. The invitation stays pending, so it works once the farm or area is switched back on.
function assertInvitationTargetActive({ farm, area }) {
  if (farm.status !== 'active') throw createHttpError(409, 'Trang trại đã ngừng hoạt động nên chưa nhận được lời mời. Vui lòng liên hệ quản lý trại.')
  if (area && area.status !== 'active') throw createHttpError(409, 'Khu vực trong lời mời đã ngừng hoạt động nên chưa nhận được lời mời. Vui lòng liên hệ quản lý trại.')
}

export async function getInvitation({ token }) {
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/i.test(token)) throw createHttpError(400, 'Liên kết lời mời không hợp lệ.')
  const invitation = await prisma.farmInvitation.findUnique({
    where: { tokenHash: crypto.createHash('sha256').update(token).digest('hex') },
    select: { email: true, role: true, status: true, expiresAt: true, farm: { select: { name: true, status: true } }, area: { select: { name: true, status: true } } },
  })
  if (!invitation || invitation.status !== 'pending' || invitation.expiresAt <= new Date()) throw createHttpError(410, 'Lời mời đã hết hạn, đã được sử dụng hoặc đã bị thu hồi.')
  assertInvitationTargetActive(invitation)
  return { email: invitation.email, role: invitation.role, farmName: invitation.farm.name, areaName: invitation.area?.name || null, expiresAt: invitation.expiresAt }
}

export async function checkInvitationEmail({ filters = {} }) {
  const email = filters.email?.trim().toLowerCase()
  const farmId = filters.farmId
  if (!/^\S+@\S+\.\S+$/.test(email || '')) return { available: false, code: 'INVALID_EMAIL' }
  const [user, pending] = await Promise.all([
    prisma.user.findUnique({ where: { email } }),
    prisma.farmInvitation.findFirst({ where: pendingInvitation({ farmId, email }) }),
  ])
  const code = user ? 'USER_EXISTS' : pending ? 'INVITATION_PENDING' : 'AVAILABLE'
  return { available: code === 'AVAILABLE', code }
}

export async function listInvitations({ filters = {}, membership }) {
  const farmId = filters.farmId
  if (!farmId) throw createHttpError(400, 'Thiếu mã trại.')
  // Expired ones are listed too, marked, so they can be sent again. Everywhere else they do not count as waiting.
  const invitations = await prisma.farmInvitation.findMany({
    where: { status: 'pending', farmId, ...(membership.role === 'AREA_MANAGER' ? { areaId: membership.areaId } : {}) },
    select: { id: true, email: true, role: true, expiresAt: true, createdAt: true, area: { select: { id: true, code: true, name: true } } },
    orderBy: { createdAt: 'desc' },
  })
  const now = new Date()
  return invitations.map((invitation) => ({ ...invitation, expired: invitation.expiresAt <= now }))
}

// A new link for an invitation: the token goes in the email, only its hash is kept. It works for one day.
function newInvitationToken() {
  const token = crypto.randomBytes(32).toString('hex')
  return { token, tokenHash: crypto.createHash('sha256').update(token).digest('hex'), expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000) }
}

const validEmail = (value) => typeof value === 'string' && /^\S+@\S+\.\S+$/.test(value)

export async function createInvitation({ input = {}, membership, actor }) {
  const email = optionalText(input.email, 'Email').trim().toLowerCase()
  const { farmId, role } = input
  let areaId = input.areaId || null
  const allowedRoles = ['OWNER', 'FARM_MANAGER', 'AREA_MANAGER', 'TECHNICIAN', 'WAREHOUSE_STAFF']
  if (!validEmail(email) || !allowedRoles.includes(role)) throw createHttpError(400, 'Email hoặc chức vụ không hợp lệ.')
  if (membership.role === 'FARM_MANAGER' && role === 'OWNER') throw createHttpError(403, 'Quản lý trại không được cấp quyền Chủ trại.')
  if (membership.role === 'AREA_MANAGER') {
    if (role !== 'TECHNICIAN') throw createHttpError(403, 'Quản lý khu vực chỉ được mời Nhân viên kỹ thuật trong khu vực của mình.')
    areaId = membership.areaId
  }
  if (!['OWNER', 'FARM_MANAGER'].includes(membership.role) && role === 'WAREHOUSE_STAFF') throw createHttpError(403, 'Chỉ Chủ trại hoặc Quản lý trại được mời Nhân viên kho.')
  if (['AREA_MANAGER', 'TECHNICIAN'].includes(role) && !areaId) throw createHttpError(400, 'Chức vụ này bắt buộc phải chọn khu vực.')
  if (['OWNER', 'FARM_MANAGER', 'WAREHOUSE_STAFF'].includes(role)) areaId = null
  if (areaId) {
    const area = await prisma.area.findFirst({ where: { id: areaId, farmId, status: 'active' } })
    if (!area) throw createHttpError(400, 'Khu vực không hợp lệ, đã ngừng hoạt động hoặc không thuộc trại.')
  }
  const [user, pending, farm] = await Promise.all([
    prisma.user.findUnique({ where: { email } }),
    prisma.farmInvitation.findFirst({ where: pendingInvitation({ farmId, email }) }),
    prisma.farm.findUnique({ where: { id: farmId } }),
  ])
  if (!farm) throw createHttpError(404, 'Không tìm thấy trại.')
  if (user) throw createHttpError(409, 'Email này đã có tài khoản trong hệ thống.')
  if (pending) throw createHttpError(409, 'Email này đã có lời mời đang chờ.')
  assertInvitationEmailAvailable()
  const { token, tokenHash, expiresAt } = newInvitationToken()
  const invitation = await prisma.$transaction(async (tx) => {
    // An older invitation for the same email that ran out is closed, so only the new one is left waiting.
    await tx.farmInvitation.updateMany({ where: { farmId, email, status: 'pending', expiresAt: { lte: new Date() } }, data: { status: 'cancelled' } })
    return tx.farmInvitation.create({ data: {
      farmId, email, role, areaId, invitedBy: actor.id,
      tokenHash, expiresAt,
    } })
  })
  try {
    await sendInvitationEmail({ to: email, farmName: farm.name, token })
  } catch (error) {
    // Nobody received the link: remove the invitation so the same email can be invited again at once.
    await prisma.farmInvitation.deleteMany({ where: { id: invitation.id, status: 'pending' } })
    console.error('Invitation email failed:', error.message)
    throw createHttpError(502, 'Không gửi được email mời nên lời mời chưa được tạo. Vui lòng thử lại.')
  }
  return { invitationId: invitation.id }
}

export async function acceptInvitation({ input = {} }) {
  const { token, password, confirmPassword } = input
  if (typeof token !== 'string' || !isAcceptablePassword(password)) throw createHttpError(400, `Liên kết hoặc mật khẩu không hợp lệ. ${PASSWORD_RULE_MESSAGE}`)
  if (password !== confirmPassword) throw createHttpError(400, 'Mật khẩu xác nhận không khớp.')
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex')
  const invitation = await prisma.farmInvitation.findUnique({ where: { tokenHash }, include: { farm: { select: { status: true } }, area: { select: { status: true } } } })
  if (!invitation || invitation.status !== 'pending' || invitation.expiresAt <= new Date()) throw createHttpError(410, 'Lời mời đã hết hạn, đã được sử dụng hoặc đã bị thu hồi.')
  // Before any account is made, so a refusal leaves nothing behind.
  assertInvitationTargetActive(invitation)
  const existingUser = await prisma.user.findUnique({ where: { email: invitation.email }, select: { id: true } })
  if (existingUser) throw createHttpError(409, 'Email này đã có tài khoản trong hệ thống.')
  let { data, error } = await neonAuth.signUp.email({ email: invitation.email, password, name: invitation.email })
  if (Number(error?.status) === 429) throw providerOutage(error)
  if (error || !data?.user) {
    // A failed previous acceptance may have created only the external auth account.
    const signedIn = await neonAuth.signIn.email({ email: invitation.email, password })
    data = signedIn.data
    error = signedIn.error
  }
  if (Number(error?.status) === 429) throw providerOutage(error)
  if (error || !data?.user || data.user.email?.toLowerCase() !== invitation.email.toLowerCase()) throw createHttpError(409, 'Không thể tạo hoặc xác thực tài khoản nhận lời mời.')
  try {
    await prisma.$transaction(async tx => {
      // Claim only a still-valid invitation; revocation must win before creating membership.
      const claimed = await tx.farmInvitation.updateMany({
        where: { id: invitation.id, status: 'pending', expiresAt: { gt: new Date() } },
        data: { status: 'accepted', acceptedAt: new Date() },
      })
      if (!claimed.count) throw createHttpError(410, 'Lời mời đã hết hạn, đã được sử dụng hoặc đã bị thu hồi.')
      await tx.user.create({ data: { id: data.user.id, email: invitation.email, displayName: data.user.name || invitation.email } })
      await tx.farmMember.create({ data: { farmId: invitation.farmId, userId: data.user.id, role: invitation.role, areaId: invitation.areaId } })
      await tx.farmInvitation.update({ where: { id: invitation.id }, data: { invitedUserId: data.user.id } })
    })
  } finally {
    await neonAuth.signOut()
  }
  return { accepted: true, email: invitation.email }
}

export async function updateProfile({ input = {}, actor }) {
  const displayName = typeof input.displayName === 'string' ? input.displayName.trim() : ''
  if (!displayName || displayName.length > 100) throw createHttpError(400, 'Họ tên phải có từ 1 đến 100 ký tự.')
  if (typeof input.phone === 'string' && input.phone.trim().length > 30) throw createHttpError(400, 'Số điện thoại không được vượt quá 30 ký tự.')
  const phone = normalizePhone(input.phone)

  const user = await prisma.user.update({
    where: { id: actor.id },
    data: { displayName, phone },
    select: { id: true, email: true, displayName: true, phone: true },
  })
  return user
}

export async function updateMembershipStatus({ input = {}, userId, actor, membership }) {
  const farmId = input.farmId
  const status = input.status
  if (!['active', 'suspended'].includes(status)) throw createHttpError(400, 'Trạng thái thành viên không hợp lệ.')
  if (userId === actor.id) throw createHttpError(400, 'Bạn không thể ngưng sử dụng chính tài khoản của mình.')

  const target = await prisma.farmMember.findUnique({
    where: { farmId_userId: { farmId, userId: userId } },
    include: { user: { select: { id: true, email: true, displayName: true } } },
  })
  if (!target) throw createHttpError(404, 'Không tìm thấy thành viên trong trại.')
  assertCanManageMember(membership, target, farmId)
  if (status === 'active' && target.status !== 'active') await assertAreaActive(farmId, target.areaId)

  try {
    const { updated, moved } = await prisma.$transaction(async (tx) => {
      const moved = await releaseDuties(tx, { farmId, userId: target.userId, ...dutiesToRelease(target, { status, role: target.role, areaId: target.areaId }) })
      const updated = await tx.farmMember.update({
        where: memberUpdateWhere(actor, membership, target),
        data: { status },
        select: { userId: true, status: true },
      })
      return { updated, moved }
    })
    announceReleasedAlerts(farmId, moved)
    return updated
  } catch (error) { rethrowMembershipChange(error) }
}

export async function updateManagedUser({ input = {}, userId, actor, membership }) {
  const farmId = input.farmId
  const target = await prisma.farmMember.findUnique({
    where: { farmId_userId: { farmId, userId: userId } },
    include: { user: { select: { id: true, email: true } } },
  })
  if (!target) throw createHttpError(404, 'Không tìm thấy thành viên trong trại.')
  assertCanManageMember(membership, target, farmId)

  const displayName = typeof input.displayName === 'string' ? input.displayName.trim() : ''
  const status = input.status
  if (!displayName || displayName.length > 100) throw createHttpError(400, 'Họ tên phải có từ 1 đến 100 ký tự.')
  if (typeof input.phone === 'string' && input.phone.trim().length > 30) throw createHttpError(400, 'Số điện thoại không được vượt quá 30 ký tự.')
  const phone = normalizePhone(input.phone)
  if (!['active', 'suspended'].includes(status)) throw createHttpError(400, 'Trạng thái thành viên không hợp lệ.')

  let role = target.role
  let areaId = target.areaId
  if (membership.role === 'AREA_MANAGER') {
    if (target.role !== 'TECHNICIAN' || target.areaId !== membership.areaId) throw createHttpError(403, 'Quản lý khu vực chỉ được sửa Nhân viên kỹ thuật trong khu vực của mình.')
  } else {
    role = input.role
    if (membership.role === 'FARM_MANAGER' && role === 'OWNER') throw createHttpError(403, 'Quản lý trại không được cấp quyền Chủ trại.')
    areaId = input.areaId || null
    if (!['OWNER', 'FARM_MANAGER', 'AREA_MANAGER', 'TECHNICIAN', 'WAREHOUSE_STAFF'].includes(role)) throw createHttpError(400, 'Chức vụ không hợp lệ.')
    if (['AREA_MANAGER', 'TECHNICIAN'].includes(role) && !areaId) throw createHttpError(400, 'Chức vụ này bắt buộc phải chọn khu vực.')
    if (['OWNER', 'FARM_MANAGER', 'WAREHOUSE_STAFF'].includes(role)) areaId = null
    if (areaId) {
      const area = await prisma.area.findFirst({ where: { id: areaId, farmId, status: 'active' }, select: { id: true } })
      if (!area) throw createHttpError(400, 'Khu vực không hợp lệ, đã ngừng hoạt động hoặc không thuộc trại đang quản lý.')
    }
  }

  if (target.userId === actor.id && (status !== 'active' || role !== target.role)) throw createHttpError(400, 'Bạn không thể đổi chức vụ hoặc ngưng sử dụng chính mình.')
  if (status === 'active' && target.status !== 'active') await assertAreaActive(farmId, areaId)
  try {
    const { result, moved } = await prisma.$transaction(async tx => {
      const moved = await releaseDuties(tx, { farmId, userId: target.userId, ...dutiesToRelease(target, { status, role, areaId }) })
      const updatedMembership = await tx.farmMember.update({
        where: memberUpdateWhere(actor, membership, target), data: { role, areaId, status }, include: { area: { select: { id: true, code: true, name: true } } },
      })
      const user = await tx.user.update({ where: { id: target.userId }, data: { displayName, phone }, select: { id: true, email: true, displayName: true, phone: true } })
      return { moved, result: { ...user, role: updatedMembership.role, status: updatedMembership.status, area: updatedMembership.area, createdAt: updatedMembership.createdAt } }
    })
    announceReleasedAlerts(farmId, moved)
    return result
  } catch (error) { rethrowMembershipChange(error) }
}

export async function revokeInvitation({ invitationId, actor }) {
  const invitation = await prisma.farmInvitation.findUnique({ where: { id: invitationId } })
  if (!invitation || invitation.status !== 'pending') throw createHttpError(404, 'Không tìm thấy lời mời đang chờ.')
  const membership = await loadMembership({ farmId: invitation.farmId, actor })
  assertCanManageMember(membership, invitation, invitation.farmId)
  const revoked = await prisma.farmInvitation.updateMany({ where: { id: invitation.id, status: 'pending', role: invitation.role, areaId: invitation.areaId, farm: writableFarm(actor, membership) }, data: { status: 'cancelled' } })
  if (!revoked.count) throw createHttpError(409, 'Lời mời đã được sử dụng hoặc đã bị thu hồi.')
  return undefined
}

// Sends an expired invitation again: the same row gets a new link and another day. The old link stops working.
export async function resendInvitation({ invitationId, actor }) {
  const invitation = await prisma.farmInvitation.findUnique({ where: { id: invitationId } })
  if (!invitation || invitation.status !== 'pending') throw createHttpError(404, 'Không tìm thấy lời mời đang chờ.')
  const membership = await loadMembership({ farmId: invitation.farmId, actor })
  assertCanManageMember(membership, invitation, invitation.farmId)
  const { id, farmId, email, role, areaId } = invitation
  if (invitation.expiresAt > new Date()) throw createHttpError(409, 'Lời mời vẫn còn hạn, chưa cần mời lại.')
  await assertAreaActive(farmId, areaId)
  const [user, waiting, farm] = await Promise.all([
    prisma.user.findUnique({ where: { email } }),
    prisma.farmInvitation.findFirst({ where: pendingInvitation({ farmId, email }) }),
    prisma.farm.findUnique({ where: { id: farmId } }),
  ])
  if (user) throw createHttpError(409, 'Email này đã có tài khoản trong hệ thống.')
  if (waiting) throw createHttpError(409, 'Email này đã có lời mời đang chờ.')
  assertInvitationEmailAvailable()
  const { token, tokenHash, expiresAt } = newInvitationToken()
  // Only while it is still expired, so of two presses at once just one gets through and one email goes out.
  const renewed = await prisma.farmInvitation.updateMany({
    where: { id, status: 'pending', expiresAt: { lte: new Date() }, role, areaId, farm: writableFarm(actor, membership) },
    data: { tokenHash, expiresAt, invitedBy: actor.id },
  })
  if (!renewed.count) throw createHttpError(409, 'Lời mời vừa được thay đổi. Hãy tải lại trang.')
  try {
    await sendInvitationEmail({ to: email, farmName: farm.name, token })
  } catch (error) {
    // Nobody received the new link: put the invitation back as expired so it can be sent again.
    await prisma.farmInvitation.updateMany({ where: { id, tokenHash }, data: { tokenHash: invitation.tokenHash, expiresAt: invitation.expiresAt, invitedBy: invitation.invitedBy } })
    console.error('Invitation email failed:', error.message)
    throw createHttpError(502, 'Không gửi được email mời. Vui lòng thử lại.')
  }
  return undefined
}
