import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db } from '../firebase';
import type {
  AdminAuditAction,
  AdminAuditLog,
  AdminInvitation,
  CanonicalRole,
  Match,
  OrganizerPermissions,
  OrganizerRecord,
  PlatformSettings,
  SuperAdminRecord,
  Tournament,
  UserProfile,
} from '../types';
import {
  canAcceptSuperAdminInvite,
  canRevokeSuperAdmin,
  DEFAULT_ORGANIZER_PERMISSIONS,
  DEFAULT_PLATFORM_SETTINGS,
  ROOT_OWNER_EMAIL,
  validateOwnershipTransfer,
  type RbacSubject,
} from '../utils/rbac';
import { verifyOrCorrectMatchResult } from './matchResultService';
import { createNotification } from './dbService';

export interface AuditActor {
  uid: string;
  username: string;
  email: string;
  role: CanonicalRole;
}

function buildAuditDoc(
  actor: AuditActor,
  params: {
    action: AdminAuditAction;
    targetType: AdminAuditLog['targetType'];
    targetId: string;
    targetLabel: string;
    previousValue?: string;
    newValue?: string;
    reason?: string;
  }
) {
  return {
    actorId: actor.uid,
    actorName: (actor.username || 'Admin').slice(0, 80),
    actorEmail: (actor.email || '').slice(0, 120),
    actorRole: actor.role,
    action: params.action,
    targetType: params.targetType,
    targetId: (params.targetId || '').slice(0, 128),
    targetLabel: (params.targetLabel || '').slice(0, 140),
    previousValue: (params.previousValue || '').slice(0, 400),
    newValue: (params.newValue || '').slice(0, 400),
    reason: (params.reason || '').slice(0, 600),
    createdAt: serverTimestamp(),
  };
}

export async function recordAdminAudit(
  actor: AuditActor,
  params: Parameters<typeof buildAuditDoc>[1]
): Promise<void> {
  const ref = doc(collection(db, 'adminAuditLogs'));
  await setDoc(ref, buildAuditDoc(actor, params));
}

// -------------------- PLATFORM SETTINGS --------------------
export async function getPlatformSettings(): Promise<PlatformSettings> {
  try {
    const snap = await getDoc(doc(db, 'platformSettings', 'global'));
    if (!snap.exists()) return { ...DEFAULT_PLATFORM_SETTINGS };
    return {
      ...DEFAULT_PLATFORM_SETTINGS,
      ...(snap.data() as Partial<PlatformSettings>),
    };
  } catch {
    return { ...DEFAULT_PLATFORM_SETTINGS };
  }
}

export async function savePlatformSettings(
  settings: Omit<PlatformSettings, 'updatedBy' | 'updatedAt'>,
  actor: AuditActor
): Promise<void> {
  const payload = {
    platformName: settings.platformName.trim().slice(0, 60) || 'DLS ARENA',
    globalBannerEnabled: Boolean(settings.globalBannerEnabled),
    globalBannerText: settings.globalBannerText.trim().slice(0, 260),
    allowOrganizerApplications: Boolean(settings.allowOrganizerApplications),
    requireEmailVerification: Boolean(settings.requireEmailVerification),
    defaultAutoPublishOnMatch: Boolean(settings.defaultAutoPublishOnMatch),
    maintenanceMode: Boolean(settings.maintenanceMode),
    supportEmail: settings.supportEmail.trim().slice(0, 120),
    updatedBy: actor.uid,
    updatedAt: serverTimestamp(),
  };
  await setDoc(doc(db, 'platformSettings', 'global'), payload, { merge: true });
  await recordAdminAudit(actor, {
    action: 'PLATFORM_SETTINGS_UPDATED',
    targetType: 'settings',
    targetId: 'global',
    targetLabel: 'Global Platform Settings',
    newValue: `banner=${payload.globalBannerEnabled}, apps=${payload.allowOrganizerApplications}, maint=${payload.maintenanceMode}`,
    reason: 'Updated global platform configuration',
  });
}

// -------------------- ORGANIZER APPLICATIONS & INVITES --------------------
export async function applyForOrganizer(
  user: UserProfile,
  note: string
): Promise<void> {
  const cleanNote = note.trim().slice(0, 500);
  if (cleanNote.length < 10) {
    throw new Error('Please briefly describe the tournaments you plan to host (at least 10 characters).');
  }
  const ref = doc(db, 'organizers', user.uid);
  const existing = await getDoc(ref);
  if (existing.exists()) {
    const status = (existing.data() as OrganizerRecord).status;
    if (status === 'active') throw new Error('You are already an approved Tournament Organizer.');
    if (status === 'pending') throw new Error('Your organizer application is already pending review.');
    if (status === 'suspended' || status === 'revoked') {
      throw new Error('Your organizer privileges are currently suspended or revoked. Contact the Super Admin.');
    }
  }

  await setDoc(ref, {
    uid: user.uid,
    email: (user.email || '').trim().toLowerCase().slice(0, 120),
    username: (user.username || 'Player').slice(0, 40),
    status: 'pending',
    permissions: { ...DEFAULT_ORGANIZER_PERMISSIONS },
    applicationNote: cleanNote,
    approvedBy: null,
    approvedByName: '',
    suspendedReason: '',
    revokedReason: '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
}

export async function inviteOrganizer(
  email: string,
  note: string,
  permissions: OrganizerPermissions,
  actor: AuditActor
): Promise<string> {
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    throw new Error('Enter a valid email address.');
  }
  const inviteRef = doc(collection(db, 'adminInvitations'));
  const auditRef = doc(collection(db, 'adminAuditLogs'));
  const batch = writeBatch(db);
  batch.set(inviteRef, {
    email: cleanEmail.slice(0, 120),
    roleType: 'organizer',
    status: 'pending',
    invitedBy: actor.uid,
    invitedByName: actor.username.slice(0, 80),
    invitedByEmail: actor.email.slice(0, 120),
    note: note.trim().slice(0, 300),
    permissions: {
      canCreateTournaments: Boolean(permissions.canCreateTournaments),
      canManagePlayers: Boolean(permissions.canManagePlayers),
      canVerifyMatches: Boolean(permissions.canVerifyMatches),
      canPublishAnnouncements: Boolean(permissions.canPublishAnnouncements),
    },
    acceptedBy: null,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.set(
    auditRef,
    buildAuditDoc(actor, {
      action: 'ORGANIZER_INVITED',
      targetType: 'invitation',
      targetId: inviteRef.id,
      targetLabel: cleanEmail,
      newValue: 'organizer invitation sent',
      reason: note.trim() || 'Invited as Tournament Organizer',
    })
  );
  await batch.commit();
  return inviteRef.id;
}

export async function acceptOrganizerInvite(
  invite: AdminInvitation,
  user: UserProfile,
  emailVerified: boolean
): Promise<void> {
  if (!emailVerified) {
    throw new Error('Please verify your email address before accepting this invitation.');
  }
  if (user.email.trim().toLowerCase() !== invite.email.trim().toLowerCase()) {
    throw new Error('This invitation belongs to a different email address.');
  }
  await runTransaction(db, async (tx) => {
    const invRef = doc(db, 'adminInvitations', invite.id);
    const invSnap = await tx.get(invRef);
    if (!invSnap.exists()) throw new Error('Invitation no longer exists.');
    const freshInv = invSnap.data() as AdminInvitation;
    if (freshInv.status !== 'pending' || freshInv.roleType !== 'organizer') {
      throw new Error('Invitation is no longer active.');
    }

    const orgRef = doc(db, 'organizers', user.uid);
    tx.set(orgRef, {
      uid: user.uid,
      email: user.email.trim().toLowerCase().slice(0, 120),
      username: user.username.slice(0, 40),
      status: 'active',
      permissions: freshInv.permissions || { ...DEFAULT_ORGANIZER_PERMISSIONS },
      applicationNote: freshInv.note || 'Accepted organizer invitation',
      approvedBy: freshInv.invitedBy,
      approvedByName: freshInv.invitedByName,
      inviteId: invite.id,
      suspendedReason: '',
      revokedReason: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    tx.update(invRef, {
      status: 'accepted',
      acceptedBy: user.uid,
      updatedAt: serverTimestamp(),
    });
  });
}

export async function approveOrganizer(
  targetUser: Pick<UserProfile, 'uid' | 'email' | 'username'>,
  permissions: OrganizerPermissions,
  actor: AuditActor
): Promise<void> {
  const batch = writeBatch(db);
  batch.set(
    doc(db, 'organizers', targetUser.uid),
    {
      uid: targetUser.uid,
      email: (targetUser.email || '').trim().toLowerCase().slice(0, 120),
      username: (targetUser.username || 'Organizer').slice(0, 40),
      status: 'active',
      permissions,
      approvedBy: actor.uid,
      approvedByName: actor.username.slice(0, 80),
      suspendedReason: '',
      revokedReason: '',
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );
  batch.update(doc(db, 'users', targetUser.uid), {
    role: 'organizer',
    updatedAt: serverTimestamp(),
  });
  batch.set(
    doc(collection(db, 'adminAuditLogs')),
    buildAuditDoc(actor, {
      action: 'ORGANIZER_APPROVED',
      targetType: 'organizer',
      targetId: targetUser.uid,
      targetLabel: targetUser.username || targetUser.email,
      newValue: 'active',
      reason: 'Approved as Tournament Organizer',
    })
  );
  await batch.commit();

  await createNotification({
    userId: targetUser.uid,
    title: 'Organizer Access Approved',
    message: 'You can now open the Organizer Hub to create and manage your DLS tournaments.',
    link: '/organizer',
    type: 'success',
  }).catch(() => {});
}

export async function updateOrganizerPermissions(
  org: OrganizerRecord,
  permissions: OrganizerPermissions,
  actor: AuditActor
): Promise<void> {
  const batch = writeBatch(db);
  batch.update(doc(db, 'organizers', org.uid), {
    permissions,
    updatedAt: serverTimestamp(),
  });
  batch.set(
    doc(collection(db, 'adminAuditLogs')),
    buildAuditDoc(actor, {
      action: 'ORGANIZER_PERMISSIONS_UPDATED',
      targetType: 'organizer',
      targetId: org.uid,
      targetLabel: org.username || org.email,
      newValue: `create=${permissions.canCreateTournaments}, players=${permissions.canManagePlayers}, verify=${permissions.canVerifyMatches}, news=${permissions.canPublishAnnouncements}`,
      reason: 'Updated organizer permissions',
    })
  );
  await batch.commit();
}

export async function setOrganizerStatus(
  org: Pick<OrganizerRecord, 'uid' | 'username' | 'email' | 'status'>,
  nextStatus: 'active' | 'suspended' | 'revoked',
  reason: string,
  actor: AuditActor
): Promise<void> {
  const cleanReason = reason.trim().slice(0, 500);
  if ((nextStatus === 'suspended' || nextStatus === 'revoked') && cleanReason.length < 3) {
    throw new Error('Please provide a brief reason for this action.');
  }

  const batch = writeBatch(db);
  const updateFields: Record<string, unknown> = {
    status: nextStatus,
    updatedAt: serverTimestamp(),
  };
  if (nextStatus === 'suspended') {
    updateFields.suspendedReason = cleanReason;
  } else if (nextStatus === 'revoked') {
    updateFields.revokedReason = cleanReason;
  } else {
    updateFields.suspendedReason = '';
    updateFields.revokedReason = '';
  }

  batch.set(doc(db, 'organizers', org.uid), updateFields, { merge: true });

  // Revoking organizer demotes role back to player while preserving ALL tournaments & history
  if (nextStatus === 'revoked') {
    batch.update(doc(db, 'users', org.uid), {
      role: 'player',
      updatedAt: serverTimestamp(),
    });
  } else if (nextStatus === 'active') {
    batch.update(doc(db, 'users', org.uid), {
      role: 'organizer',
      updatedAt: serverTimestamp(),
    });
  }

  const action: AdminAuditAction =
    nextStatus === 'suspended'
      ? 'ORGANIZER_SUSPENDED'
      : nextStatus === 'revoked'
      ? 'ORGANIZER_REVOKED'
      : 'ORGANIZER_REACTIVATED';

  batch.set(
    doc(collection(db, 'adminAuditLogs')),
    buildAuditDoc(actor, {
      action,
      targetType: 'organizer',
      targetId: org.uid,
      targetLabel: org.username || org.email,
      previousValue: org.status,
      newValue: nextStatus,
      reason: cleanReason || `Organizer set to ${nextStatus}`,
    })
  );
  await batch.commit();

  await createNotification({
    userId: org.uid,
    title:
      nextStatus === 'active'
        ? 'Organizer Access Restored'
        : nextStatus === 'suspended'
        ? 'Organizer Access Suspended'
        : 'Organizer Access Revoked',
    message:
      nextStatus === 'active'
        ? 'Your Tournament Organizer privileges have been restored.'
        : `Reason: ${cleanReason}. Your past tournament history remains preserved.`,
    link: '/dashboard',
    type: nextStatus === 'active' ? 'success' : 'warning',
  }).catch(() => {});
}

// -------------------- TOURNAMENT MANAGEMENT (SUPER ADMIN) --------------------
export async function assignTournamentManager(
  tournament: Tournament,
  manager: Pick<UserProfile, 'uid' | 'username'>,
  actor: AuditActor
): Promise<void> {
  const currentManagers = Array.from(
    new Set([...(tournament.assignedManagers || [tournament.creatorId]), manager.uid])
  );
  const batch = writeBatch(db);
  batch.update(doc(db, 'tournaments', tournament.id), {
    assignedManagers: currentManagers,
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'tournamentManagers', `${tournament.id}_${manager.uid}`), {
    tournamentId: tournament.id,
    tournamentName: tournament.name,
    organizerUid: manager.uid,
    organizerName: manager.username,
    role: 'manager',
    assignedBy: actor.uid,
    assignedAt: serverTimestamp(),
  });
  batch.set(
    doc(collection(db, 'adminAuditLogs')),
    buildAuditDoc(actor, {
      action: 'TOURNAMENT_MANAGER_ASSIGNED',
      targetType: 'tournament',
      targetId: tournament.id,
      targetLabel: tournament.name,
      newValue: manager.username,
      reason: `Assigned ${manager.username} as tournament manager`,
    })
  );
  await batch.commit();
}

export async function removeTournamentManager(
  tournament: Tournament,
  managerUid: string,
  managerName: string,
  actor: AuditActor
): Promise<void> {
  const updated = (tournament.assignedManagers || []).filter((id) => id !== managerUid);
  const batch = writeBatch(db);
  batch.update(doc(db, 'tournaments', tournament.id), {
    assignedManagers: updated,
    updatedAt: serverTimestamp(),
  });
  batch.delete(doc(db, 'tournamentManagers', `${tournament.id}_${managerUid}`));
  batch.set(
    doc(collection(db, 'adminAuditLogs')),
    buildAuditDoc(actor, {
      action: 'TOURNAMENT_MANAGER_REMOVED',
      targetType: 'tournament',
      targetId: tournament.id,
      targetLabel: tournament.name,
      previousValue: managerName,
      reason: `Removed ${managerName} from managing this tournament`,
    })
  );
  await batch.commit();
}

export async function transferTournamentOwnership(
  tournament: Tournament,
  newOwner: UserProfile,
  actor: AuditActor,
  actorSubject: RbacSubject,
  newOwnerOrgRecord: OrganizerRecord | null,
  reason: string
): Promise<void> {
  const check = validateOwnershipTransfer(tournament, newOwner, actorSubject, newOwnerOrgRecord);
  if (!check.ok) throw new Error(check.reason);

  const prevOwnerName = tournament.creatorName || tournament.ownerOrganizerId || tournament.creatorId;
  const nextManagers = Array.from(
    new Set([
      ...(tournament.assignedManagers || []).filter((id) => id !== tournament.creatorId),
      newOwner.uid,
    ])
  );

  const batch = writeBatch(db);
  batch.update(doc(db, 'tournaments', tournament.id), {
    creatorId: newOwner.uid,
    creatorName: newOwner.username,
    ownerOrganizerId: newOwner.uid,
    assignedManagers: nextManagers,
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'tournamentManagers', `${tournament.id}_${newOwner.uid}`), {
    tournamentId: tournament.id,
    tournamentName: tournament.name,
    organizerUid: newOwner.uid,
    organizerName: newOwner.username,
    role: 'owner',
    assignedBy: actor.uid,
    assignedAt: serverTimestamp(),
  });
  batch.set(
    doc(collection(db, 'adminAuditLogs')),
    buildAuditDoc(actor, {
      action: 'TOURNAMENT_OWNERSHIP_TRANSFERRED',
      targetType: 'tournament',
      targetId: tournament.id,
      targetLabel: tournament.name,
      previousValue: prevOwnerName,
      newValue: newOwner.username,
      reason: reason.trim() || 'Ownership transferred by Super Admin',
    })
  );
  await batch.commit();

  await createNotification({
    userId: newOwner.uid,
    title: 'Tournament Ownership Assigned',
    message: `You are now the owner of "${tournament.name}". Manage it from your Organizer Hub.`,
    link: '/organizer',
    type: 'tournament',
  }).catch(() => {});
}

export async function setTournamentSuspended(
  tournament: Tournament,
  suspend: boolean,
  reason: string,
  actor: AuditActor
): Promise<void> {
  const cleanReason = reason.trim().slice(0, 500);
  if (suspend && cleanReason.length < 3) {
    throw new Error('Provide a reason for suspending this tournament.');
  }
  const batch = writeBatch(db);
  batch.update(doc(db, 'tournaments', tournament.id), {
    isSuspended: suspend,
    suspendedReason: suspend ? cleanReason : '',
    suspendedAt: suspend ? serverTimestamp() : null,
    updatedAt: serverTimestamp(),
  });
  batch.set(
    doc(collection(db, 'adminAuditLogs')),
    buildAuditDoc(actor, {
      action: suspend ? 'TOURNAMENT_SUSPENDED' : 'TOURNAMENT_REACTIVATED',
      targetType: 'tournament',
      targetId: tournament.id,
      targetLabel: tournament.name,
      previousValue: tournament.isSuspended ? 'suspended' : 'active',
      newValue: suspend ? 'suspended' : 'active',
      reason: cleanReason || (suspend ? 'Suspended by Super Admin' : 'Reactivated by Super Admin'),
    })
  );
  await batch.commit();
}

export async function protectedDeleteTournament(
  tournament: Tournament,
  confirmationText: string,
  reason: string,
  actor: AuditActor
): Promise<void> {
  if (['funded_locked', 'payout_pending', 'paid_out'].includes(tournament.prizeStatus || 'none')) {
    throw new Error('Cannot delete a tournament with locked or paid prize escrow records.');
  }
  if (confirmationText.trim() !== tournament.name.trim()) {
    throw new Error(`Type the exact tournament name "${tournament.name}" to confirm deletion.`);
  }
  const cleanReason = reason.trim().slice(0, 500);
  if (cleanReason.length < 5) {
    throw new Error('Provide a clear reason for deleting this tournament.');
  }
  await deleteDoc(doc(db, 'tournaments', tournament.id));
  await recordAdminAudit(actor, {
    action: 'TOURNAMENT_DELETED',
    targetType: 'tournament',
    targetId: tournament.id,
    targetLabel: tournament.name,
    previousValue: `owner=${tournament.creatorName}, participants=${tournament.participantCount}`,
    newValue: 'deleted',
    reason: cleanReason,
  });
}

// -------------------- PLAYER CONTROLS --------------------
export async function setGlobalPlayerSuspended(
  target: UserProfile,
  suspend: boolean,
  reason: string,
  actor: AuditActor
): Promise<void> {
  if (target.email?.trim().toLowerCase() === ROOT_OWNER_EMAIL) {
    throw new Error('The platform owner account cannot be suspended.');
  }
  if (target.uid === actor.uid) {
    throw new Error('You cannot suspend your own account.');
  }
  const batch = writeBatch(db);
  batch.update(doc(db, 'users', target.uid), {
    suspended: suspend,
    updatedAt: serverTimestamp(),
  });
  batch.set(
    doc(collection(db, 'adminAuditLogs')),
    buildAuditDoc(actor, {
      action: suspend ? 'PLAYER_SUSPENDED_GLOBAL' : 'PLAYER_REACTIVATED_GLOBAL',
      targetType: 'user',
      targetId: target.uid,
      targetLabel: target.username || target.email,
      previousValue: target.suspended ? 'suspended' : 'active',
      newValue: suspend ? 'suspended' : 'active',
      reason: reason.trim() || (suspend ? 'Suspended platform-wide' : 'Reactivated platform-wide'),
    })
  );
  await batch.commit();
}

export async function setTournamentPlayerEligibility(
  participantDocId: string,
  tournament: Tournament,
  playerUid: string,
  playerName: string,
  eligibilityStatus: 'active' | 'suspended' | 'disqualified',
  reason: string,
  actor: AuditActor
): Promise<void> {
  const cleanReason = reason.trim().slice(0, 400);
  if (eligibilityStatus !== 'active' && cleanReason.length < 3) {
    throw new Error('Provide a brief reason for disqualifying or suspending this player from the tournament.');
  }
  await updateDoc(doc(db, 'tournamentParticipants', participantDocId), {
    eligibilityStatus,
    disqualifiedReason: eligibilityStatus === 'active' ? '' : cleanReason,
    ...(eligibilityStatus === 'disqualified' ? { status: 'rejected' } : {}),
  });
  await recordAdminAudit(actor, {
    action:
      eligibilityStatus === 'active'
        ? 'PLAYER_REINSTATED_TOURNAMENT'
        : 'PLAYER_DISQUALIFIED_TOURNAMENT',
    targetType: 'user',
    targetId: playerUid,
    targetLabel: `${playerName} (${tournament.name})`,
    newValue: eligibilityStatus,
    reason: cleanReason || `Tournament-only eligibility set to ${eligibilityStatus}`,
  });
  await createNotification({
    userId: playerUid,
    title:
      eligibilityStatus === 'active'
        ? `Reinstated in ${tournament.name}`
        : `Eligibility Update: ${tournament.name}`,
    message:
      eligibilityStatus === 'active'
        ? 'You have been reinstated for this tournament.'
        : `Your status in ${tournament.name} was set to ${eligibilityStatus}. Reason: ${cleanReason}`,
    link: `/tournaments/${tournament.id}`,
    type: eligibilityStatus === 'active' ? 'success' : 'warning',
  }).catch(() => {});
}

// -------------------- ADDITIONAL SUPER ADMINS --------------------
export async function inviteSuperAdmin(
  email: string,
  note: string,
  actor: AuditActor
): Promise<string> {
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    throw new Error('Enter a valid email address.');
  }
  if (cleanEmail === ROOT_OWNER_EMAIL) {
    throw new Error('The platform owner already holds permanent Super Admin privileges.');
  }
  const inviteRef = doc(collection(db, 'adminInvitations'));
  const batch = writeBatch(db);
  batch.set(inviteRef, {
    email: cleanEmail.slice(0, 120),
    roleType: 'super_admin',
    status: 'pending',
    invitedBy: actor.uid,
    invitedByName: actor.username.slice(0, 80),
    invitedByEmail: actor.email.slice(0, 120),
    note: note.trim().slice(0, 300),
    acceptedBy: null,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.set(
    doc(collection(db, 'adminAuditLogs')),
    buildAuditDoc(actor, {
      action: 'SUPER_ADMIN_INVITED',
      targetType: 'invitation',
      targetId: inviteRef.id,
      targetLabel: cleanEmail,
      newValue: 'super_admin invitation pending',
      reason: note.trim() || 'Appointed additional Super Admin',
    })
  );
  await batch.commit();
  return inviteRef.id;
}

export async function acceptSuperAdminInvite(
  invite: AdminInvitation,
  user: UserProfile,
  emailVerified: boolean
): Promise<void> {
  const check = canAcceptSuperAdminInvite(invite, user.email, emailVerified);
  if (!check.ok) throw new Error(check.reason);

  await runTransaction(db, async (tx) => {
    const invRef = doc(db, 'adminInvitations', invite.id);
    const invSnap = await tx.get(invRef);
    if (!invSnap.exists()) throw new Error('Invitation no longer exists.');
    const freshInv = invSnap.data() as AdminInvitation;
    const recheck = canAcceptSuperAdminInvite(
      { ...freshInv, id: invSnap.id },
      user.email,
      emailVerified
    );
    if (!recheck.ok) throw new Error(recheck.reason);

    tx.set(doc(db, 'superAdmins', user.uid), {
      uid: user.uid,
      email: user.email.trim().toLowerCase().slice(0, 120),
      username: user.username.slice(0, 40),
      status: 'active',
      appointedBy: freshInv.invitedBy,
      appointedByEmail: freshInv.invitedByEmail,
      inviteId: invite.id,
      isRootOwner: false,
      revokedBy: null,
      revokedReason: '',
      appointedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    tx.update(invRef, {
      status: 'accepted',
      acceptedBy: user.uid,
      updatedAt: serverTimestamp(),
    });
    tx.set(
      doc(collection(db, 'adminAuditLogs')),
      buildAuditDoc(
        {
          uid: user.uid,
          username: user.username,
          email: user.email,
          role: 'super_admin',
        },
        {
          action: 'SUPER_ADMIN_ACCEPTED',
          targetType: 'super_admin',
          targetId: user.uid,
          targetLabel: user.email,
          newValue: `active (appointed by ${freshInv.invitedByEmail})`,
          reason: 'Accepted verified Super Admin invitation',
        }
      )
    );
  });
}

export async function revokeSuperAdmin(
  target: SuperAdminRecord,
  reason: string,
  actor: AuditActor,
  actorSubject: RbacSubject
): Promise<void> {
  const check = canRevokeSuperAdmin(target, actorSubject);
  if (!check.ok) throw new Error(check.reason);
  const cleanReason = reason.trim().slice(0, 500);
  if (cleanReason.length < 3) {
    throw new Error('Provide a reason for revoking this Super Admin.');
  }

  const batch = writeBatch(db);
  batch.update(doc(db, 'superAdmins', target.uid), {
    status: 'revoked',
    revokedBy: actor.uid,
    revokedReason: cleanReason,
    updatedAt: serverTimestamp(),
  });
  batch.set(
    doc(collection(db, 'adminAuditLogs')),
    buildAuditDoc(actor, {
      action: 'SUPER_ADMIN_REVOKED',
      targetType: 'super_admin',
      targetId: target.uid,
      targetLabel: target.email,
      previousValue: 'active',
      newValue: 'revoked',
      reason: cleanReason,
    })
  );
  await batch.commit();
}

// -------------------- SUPER ADMIN MATCH OVERRIDE --------------------
export async function overrideMatchDecision(params: {
  match: Match;
  player1Score: number;
  player2Score: number;
  penaltyWinnerId?: string | null;
  reason: string;
  actor: AuditActor;
  reviewerProfile: UserProfile;
}): Promise<void> {
  const cleanReason = params.reason.trim();
  if (cleanReason.length < 5) {
    throw new Error('A clear override reason (at least 5 characters) is required.');
  }
  await verifyOrCorrectMatchResult({
    matchId: params.match.id,
    finalPlayerAScore: params.player1Score,
    finalPlayerBScore: params.player2Score,
    penaltyWinnerId: params.penaltyWinnerId || null,
    verificationReason: `[SUPER ADMIN OVERRIDE] ${cleanReason}`,
    reviewer: params.reviewerProfile,
    isAdminActor: true,
  });
  await recordAdminAudit(params.actor, {
    action: 'MATCH_DECISION_OVERRIDDEN',
    targetType: 'match',
    targetId: params.match.id,
    targetLabel: `${params.match.player1Name} vs ${params.match.player2Name} (${params.match.tournamentName})`,
    previousValue: `${params.match.player1Score ?? '-'} - ${params.match.player2Score ?? '-'} (${params.match.resultStatus || params.match.status})`,
    newValue: `${params.player1Score} - ${params.player2Score} (Verified)`,
    reason: cleanReason,
  });
}

// -------------------- QUERIES --------------------
export async function fetchAdminAuditLogs(maxCount = 150): Promise<AdminAuditLog[]> {
  const snap = await getDocs(
    query(collection(db, 'adminAuditLogs'), orderBy('createdAt', 'desc'), limit(maxCount))
  );
  return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AdminAuditLog, 'id'>) }));
}

export async function fetchOrganizers(): Promise<OrganizerRecord[]> {
  const snap = await getDocs(query(collection(db, 'organizers'), limit(200)));
  return snap.docs.map((d) => ({ ...(d.data() as OrganizerRecord), uid: d.id }));
}

export async function fetchSuperAdmins(): Promise<SuperAdminRecord[]> {
  const snap = await getDocs(query(collection(db, 'superAdmins'), limit(100)));
  return snap.docs.map((d) => ({ ...(d.data() as SuperAdminRecord), uid: d.id }));
}

export async function fetchAdminInvitations(): Promise<AdminInvitation[]> {
  const snap = await getDocs(
    query(collection(db, 'adminInvitations'), orderBy('createdAt', 'desc'), limit(100))
  );
  return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AdminInvitation, 'id'>) }));
}

export async function revokeInvitation(invite: AdminInvitation, actor: AuditActor): Promise<void> {
  await updateDoc(doc(db, 'adminInvitations', invite.id), {
    status: 'revoked',
    updatedAt: serverTimestamp(),
  });
  await recordAdminAudit(actor, {
    action: invite.roleType === 'super_admin' ? 'SUPER_ADMIN_REVOKED' : 'ORGANIZER_REVOKED',
    targetType: 'invitation',
    targetId: invite.id,
    targetLabel: invite.email,
    previousValue: 'pending',
    newValue: 'revoked',
    reason: 'Invitation revoked by Super Admin',
  });
}

export async function setMatchPostponed(
  match: Match,
  postponed: boolean,
  reason: string
): Promise<void> {
  await updateDoc(doc(db, 'matches', match.id), {
    postponed,
    postponedReason: postponed ? reason.trim().slice(0, 300) : '',
    updatedAt: serverTimestamp(),
  });
}

export async function findPendingUserByEmail(email: string): Promise<UserProfile | null> {
  const snap = await getDocs(
    query(collection(db, 'users'), where('email', '==', email.trim()), limit(1))
  );
  if (snap.empty) return null;
  const d = snap.docs[0];
  return { ...(d.data() as UserProfile), uid: d.id, id: d.id };
}
