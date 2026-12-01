import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addAdminProfile,
  appendDirectMessage,
  appendGroupMessage,
  buildGroupMembersList,
  computeChatStats,
  formatAppLastSeen,
  parseTelegramUsernameInput,
  removeAdminProfile,
  toggleAdminMute,
  toggleDirectMessageReaction,
  toggleGroupMessageReaction,
  updateAdminProfile,
  updateGroupConfig,
} from './profileLogic';
import type { AdminGroupConfig, TelegramUserProfile } from '../types';

test('parseTelegramUsernameInput accepts plain username, @username, and t.me links', () => {
  const plain = parseTelegramUsernameInput('iamhim61');
  assert.equal(plain.ok, true);
  if (plain.ok) {
    assert.equal(plain.username, '@iamhim61');
    assert.equal(plain.id, 'admin-iamhim61');
  }

  const atHandle = parseTelegramUsernameInput('@Sports_Desk');
  assert.equal(atHandle.ok, true);
  if (atHandle.ok) {
    assert.equal(atHandle.username, '@sports_desk');
    assert.equal(atHandle.formattedName, 'Sports Desk');
  }

  const link = parseTelegramUsernameInput('https://t.me/AddisEditor');
  assert.equal(link.ok, true);
  if (link.ok) {
    assert.equal(link.username, '@addiseditor');
  }

  const invalid = parseTelegramUsernameInput('ab');
  assert.equal(invalid.ok, false);
});

test('addAdminProfile prevents duplicates and owner self-add, and supports removal and mute', () => {
  const initial: TelegramUserProfile[] = [
    {
      id: 'admin-dawit',
      name: 'Dawit',
      username: '@dawit_desk',
      bio: 'Football desk',
      lastSeen: 'last seen 5m ago',
      verified: true,
      role: 'admin',
      muted: false,
      addedAt: 1000,
    },
  ];

  const dup = addAdminProfile(initial, { name: 'Dawit', username: '@dawit_desk' }, '@nexuss_onyx');
  assert.equal(dup.added, false);

  const selfAdd = addAdminProfile(
    initial,
    { name: 'Owner', username: '@nexuss_onyx' },
    '@nexuss_onyx'
  );
  assert.equal(selfAdd.added, false);

  const added = addAdminProfile(
    initial,
    {
      name: 'Y',
      username: '@Iamhim61',
      bio: 'It is not that deep',
      lastSeen: 'last seen recently',
      fetchedFromTelegram: true,
    },
    '@nexuss_onyx'
  );
  assert.equal(added.added, true);
  assert.equal(added.admins.length, 2);
  assert.equal(added.admins[0].username, '@iamhim61');

  const muted = toggleAdminMute(added.admins, 'admin-dawit');
  assert.equal(muted.find((a) => a.id === 'admin-dawit')?.muted, true);

  const updated = updateAdminProfile(muted, { id: 'admin-dawit', bio: 'Updated bio' });
  assert.equal(updated.find((a) => a.id === 'admin-dawit')?.bio, 'Updated bio');

  const removed = removeAdminProfile(updated, 'admin-dawit');
  assert.equal(removed.length, 1);
});

test('appendDirectMessage and computeChatStats track messages, replies, links, and media', () => {
  let chats = appendDirectMessage({}, {
    adminId: 'admin-1',
    sender: 'admin',
    text: 'Check https://t.me/addispitch for the latest highlight',
    timestamp: '8:57 PM',
  });

  chats = appendDirectMessage(chats, {
    adminId: 'admin-1',
    sender: 'owner',
    text: 'Got it, translating now.',
    replyTo: {
      id: chats['admin-1'][0].id,
      senderName: 'Dawit',
      text: 'Check https://t.me/addispitch',
    },
    mediaUrl: '/src/assets/images/stadium_pitch_monochrome_1795932581870.jpg',
    timestamp: '8:59 PM',
  });

  assert.equal(chats['admin-1'].length, 2);
  assert.equal(chats['admin-1'][1].replyTo?.senderName, 'Dawit');

  const stats = computeChatStats(chats['admin-1'], 4);
  assert.equal(stats.photosCount, 1);
  assert.equal(stats.linksCount, 1);
  assert.equal(stats.groupsInCommon, 3);
});

test('formatAppLastSeen formats relative activity labels', () => {
  const base = 1_700_000_000_000;
  assert.equal(formatAppLastSeen(base, base + 20_000), 'online');
  assert.equal(formatAppLastSeen(base, base + 5 * 60_000), 'last seen 5m ago');
  assert.equal(formatAppLastSeen(base, base + 3 * 3600_000), 'last seen 3h ago');
  assert.equal(formatAppLastSeen(base, base + 48 * 3600_000), 'last seen recently');
});

test('single admins group unites owner and all admins, supports renaming, PFP, messages, and reactions', () => {
  const owner: TelegramUserProfile = {
    id: 'owner-primary',
    name: 'Nexuss Onyx',
    username: '@nexuss_onyx',
    bio: 'Owner',
    lastSeen: 'online',
    verified: true,
    role: 'owner',
    addedAt: 1000,
  };
  const admins: TelegramUserProfile[] = [
    {
      id: 'admin-dawit',
      name: 'Dawit',
      username: '@dawit_desk',
      bio: 'Editor',
      lastSeen: 'last seen recently',
      verified: true,
      role: 'admin',
      addedAt: 2000,
    },
  ];

  const members = buildGroupMembersList(owner, admins);
  assert.equal(members.length, 2);
  assert.equal(members[0].role, 'owner');
  assert.equal(members[1].username, '@dawit_desk');

  let group: AdminGroupConfig = { name: 'Journalist AI Admins', avatarUrl: null };
  group = updateGroupConfig(group, {
    name: 'Ethio Sports Admins',
    avatarUrl: 'data:image/jpeg;base64,abc',
  });
  assert.equal(group.name, 'Ethio Sports Admins');
  assert.equal(group.avatarUrl, 'data:image/jpeg;base64,abc');

  // Empty name preserves existing name
  group = updateGroupConfig(group, { name: '   ' });
  assert.equal(group.name, 'Ethio Sports Admins');

  let groupMsgs = appendGroupMessage([], {
    sender: admins[0],
    text: 'ዜና እየሰራሁ ነው',
    timestamp: '11:08 AM',
  });
  assert.equal(groupMsgs.length, 1);
  assert.equal(groupMsgs[0].senderRole, 'admin');

  groupMsgs = toggleGroupMessageReaction(groupMsgs, groupMsgs[0].id, '👍');
  assert.equal(groupMsgs[0].reactions?.[0].count, 1);
  assert.equal(groupMsgs[0].reactions?.[0].reactedByOwner, true);

  groupMsgs = toggleGroupMessageReaction(groupMsgs, groupMsgs[0].id, '👍');
  assert.equal(groupMsgs[0].reactions?.length, 0);
});

test('toggleDirectMessageReaction adds, increments, and removes emoji reactions in contact P2P chats', () => {
  let chats = appendDirectMessage({}, {
    adminId: 'admin-1',
    sender: 'admin',
    text: 'Draft ready for review',
    timestamp: '9:00 AM',
  });
  const msgId = chats['admin-1'][0].id;

  chats = toggleDirectMessageReaction(chats, 'admin-1', msgId, '❤️');
  assert.equal(chats['admin-1'][0].reactions?.[0].emoji, '❤️');
  assert.equal(chats['admin-1'][0].reactions?.[0].count, 1);
  assert.equal(chats['admin-1'][0].reactions?.[0].reactedByOwner, true);

  chats = toggleDirectMessageReaction(chats, 'admin-1', msgId, '🔥');
  assert.equal(chats['admin-1'][0].reactions?.length, 2);

  chats = toggleDirectMessageReaction(chats, 'admin-1', msgId, '❤️');
  assert.equal(chats['admin-1'][0].reactions?.length, 1);
  assert.equal(chats['admin-1'][0].reactions?.[0].emoji, '🔥');
});

import {
  formatDisplayPhone,
  normalizeTelegramPhoneInput,
  validateTelegramOtpCode,
} from './profileLogic';

test('normalizeTelegramPhoneInput and validateTelegramOtpCode validate user inputs accurately', () => {
  const validPhone = normalizeTelegramPhoneInput('+251 91-234-5678');
  assert.equal(validPhone.ok, true);
  if (validPhone.ok) {
    assert.equal(validPhone.phone, '+251912345678');
  }

  const noPlus = normalizeTelegramPhoneInput('251912345678');
  assert.equal(noPlus.ok, true);
  if (noPlus.ok) {
    assert.equal(noPlus.phone, '+251912345678');
  }

  assert.equal(normalizeTelegramPhoneInput('abc').ok, false);
  assert.equal(normalizeTelegramPhoneInput('').ok, false);

  const validCode = validateTelegramOtpCode(' 123 45 ');
  assert.equal(validCode.ok, true);
  if (validCode.ok) {
    assert.equal(validCode.code, '12345');
  }
  assert.equal(validateTelegramOtpCode('12ab').ok, false);

  assert.equal(formatDisplayPhone('+251912345678'), '+251 ••• 5678');
  assert.equal(formatDisplayPhone(undefined), 'Not available');
});

import {
  OWNER_INVITATION_CODE,
  canManageAdmins,
  canWriteWorkspace,
  ensureAdminsHaveInvitationCodes,
  generateAdminInvitationCode,
  isAdminMutedReadOnly,
  verifyLocalInvitationCode,
} from './profileLogic';

test('invitation code generation, verification, and owner-only admin addition', () => {
  assert.equal(OWNER_INVITATION_CODE, '07812345');
  assert.equal(canManageAdmins('owner'), true);
  assert.equal(canManageAdmins('admin'), false);
  assert.equal(canManageAdmins(null), false);

  const codeA = generateAdminInvitationCode();
  const codeB = generateAdminInvitationCode();
  assert.equal(codeA.length, 8);
  assert.equal(codeB.length, 8);
  assert.match(codeA, /^[A-Z2-9]{8}$/);
  assert.notEqual(codeA, codeB);
  assert.notEqual(codeA, OWNER_INVITATION_CODE);

  // Non-owner cannot add admins
  const blocked = addAdminProfile(
    [],
    { name: 'Dawit', username: '@dawit_desk' },
    '@nexuss_onyx',
    'admin'
  );
  assert.equal(blocked.added, false);
  assert.equal(blocked.admins.length, 0);

  // Owner can add admin and receives a short unguessable invitationCode
  const created = addAdminProfile(
    [],
    { name: 'Dawit', username: '@dawit_desk' },
    '@nexuss_onyx',
    'owner'
  );
  assert.equal(created.added, true);
  assert.ok(created.addedAdmin?.invitationCode);
  assert.equal(created.addedAdmin?.invitationCode?.length, 8);

  // Owner code unlocks owner role
  const ownerVerify = verifyLocalInvitationCode('07812345', created.admins);
  assert.equal(ownerVerify.ok, true);
  if (ownerVerify.ok) {
    assert.equal(ownerVerify.role, 'owner');
  }

  // Admin code unlocks matching admin role (trimmed / case-insensitive)
  const adminVerify = verifyLocalInvitationCode(
    ` ${created.addedAdmin!.invitationCode!.toLowerCase()} `,
    created.admins
  );
  assert.equal(adminVerify.ok, true);
  if (adminVerify.ok && adminVerify.role === 'admin') {
    assert.equal(adminVerify.admin.id, created.addedAdmin!.id);
  }

  // Invalid or empty codes fail
  assert.equal(verifyLocalInvitationCode('', created.admins).ok, false);
  assert.equal(verifyLocalInvitationCode('99999999', created.admins).ok, false);

  // Legacy admins without invite codes are backfilled while preserving existing codes
  const backfilled = ensureAdminsHaveInvitationCodes([
    {
      id: 'admin-legacy',
      name: 'Legacy',
      username: '@legacy_admin',
      bio: '',
      lastSeen: 'online',
      verified: false,
      role: 'admin',
      addedAt: 1000,
    },
    created.addedAdmin!,
  ]);
  assert.ok(backfilled[0].invitationCode);
  assert.equal(backfilled[1].invitationCode, created.addedAdmin!.invitationCode);
});

test('muting an admin grants read-only permission and owner-only remove revokes invite access', () => {
  assert.equal(isAdminMutedReadOnly('owner', true), false);
  assert.equal(canWriteWorkspace('owner', true), true);
  assert.equal(isAdminMutedReadOnly('admin', false), false);
  assert.equal(canWriteWorkspace('admin', false), true);
  assert.equal(isAdminMutedReadOnly('admin', true), true);
  assert.equal(canWriteWorkspace('admin', true), false);
  assert.equal(canWriteWorkspace(null, false), false);

  const created = addAdminProfile(
    [],
    { name: 'Dawit', username: '@dawit_desk' },
    '@nexuss_onyx',
    'owner'
  );
  assert.equal(created.added, true);
  const adminId = created.addedAdmin!.id;
  const inviteCode = created.addedAdmin!.invitationCode!;

  // Non-owner cannot mute or remove
  const blockedMute = toggleAdminMute(created.admins, adminId, 'admin');
  assert.equal(blockedMute[0].muted, false);
  const blockedRemove = removeAdminProfile(created.admins, adminId, 'admin');
  assert.equal(blockedRemove.length, 1);

  // Owner mutes admin -> read-only mode
  const mutedList = toggleAdminMute(created.admins, adminId, 'owner');
  assert.equal(mutedList[0].muted, true);
  assert.equal(isAdminMutedReadOnly('admin', mutedList[0].muted), true);
  assert.equal(canWriteWorkspace('admin', mutedList[0].muted), false);

  // Verify returns updated muted admin
  const verifiedMuted = verifyLocalInvitationCode(inviteCode, mutedList);
  assert.equal(verifiedMuted.ok, true);
  if (verifiedMuted.ok && verifiedMuted.role === 'admin') {
    assert.equal(verifiedMuted.admin.muted, true);
  }

  // Owner unmutes admin -> write permission restored
  const unmutedList = toggleAdminMute(mutedList, adminId, 'owner');
  assert.equal(unmutedList[0].muted, false);
  assert.equal(canWriteWorkspace('admin', unmutedList[0].muted), true);

  // Owner removes admin -> invitation code is immediately rejected
  const afterRemove = removeAdminProfile(unmutedList, adminId, 'owner');
  assert.equal(afterRemove.length, 0);
  assert.equal(verifyLocalInvitationCode(inviteCode, afterRemove).ok, false);

  // buildGroupMembersList deduplicates if caller passes same profile id in both slots
  const deduped = buildGroupMembersList(created.addedAdmin!, created.admins);
  assert.equal(deduped.length, 1);
});


