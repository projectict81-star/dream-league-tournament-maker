import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import type {
  CreatorDonation,
  Match,
  MatchResult,
  PaidPlanId,
  PlatformConfig,
  PrizeDeposit,
  PrizePayout,
  PrizeSplitId,
  SubscriptionPayment,
  Tournament,
  TournamentFormat,
  TournamentParticipant,
  UserProfile,
} from '../types';
import { generateDlsMatchCode, generateInviteCode } from '../utils/constants';
import {
  calculatePrizeBreakdown,
  getSubscriptionExpiryDate,
  isValidMtnPhone,
  isValidTransactionId,
  MAX_DONATION_UGX,
  MAX_PRIZE_POOL_UGX,
  MIN_DONATION_UGX,
  MIN_PRIZE_POOL_UGX,
  MTN_PAYMENT_CHANNEL_ID,
  normalizePhone,
  normalizeTransactionId,
  PAID_PLANS,
} from '../utils/subscription';
import {
  calculateStandings,
  generateGroupStageFixtures,
  generateKnockoutFixtures,
  generateRoundRobinFixtures,
} from '../utils/tournamentEngine';
import {
  claimServerFreeTrial,
  releaseRejectedTxReference,
  reservePaymentReference,
} from './securityService';

// -------------------- NOTIFICATIONS --------------------
export async function createNotification({
  userId,
  title,
  message,
  link = '/notifications',
  type = 'info',
  tournamentId,
  category,
}: {
  userId: string;
  title: string;
  message: string;
  link?: string;
  type?: 'info' | 'success' | 'warning' | 'tournament';
  tournamentId?: string;
  category?: string;
}): Promise<void> {
  if (!userId) return;
  try {
    const payload: Record<string, unknown> = {
      userId,
      title: title.slice(0, 120),
      message: message.slice(0, 500),
      link: link.slice(0, 200),
      type,
      read: false,
      createdAt: serverTimestamp(),
    };
    if (tournamentId) payload.tournamentId = tournamentId;
    if (category) payload.category = category;
    await addDoc(collection(db, 'notifications'), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'notifications');
  }
}

export async function notifyMany(
  userIds: (string | null | undefined)[],
  payloadBuilder: (uid: string) => {
    title: string;
    message: string;
    link?: string;
    type?: 'info' | 'success' | 'warning' | 'tournament';
    tournamentId?: string;
    category?: string;
  }
): Promise<void> {
  const uniqueIds = Array.from(new Set(userIds.filter((id): id is string => Boolean(id))));
  await Promise.all(
    uniqueIds.map((uid) => createNotification({ userId: uid, ...payloadBuilder(uid) }))
  );
}

export async function markNotificationRead(notifId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'notifications', notifId), { read: true });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `notifications/${notifId}`);
  }
}

export async function markAllNotificationsRead(userId: string): Promise<void> {
  try {
    const snap = await getDocs(
      query(
        collection(db, 'notifications'),
        where('userId', '==', userId),
        where('read', '==', false),
        limit(100)
      )
    );
    if (snap.empty) return;
    const batch = writeBatch(db);
    snap.docs.forEach((d) => batch.update(d.ref, { read: true }));
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'notifications');
  }
}

// -------------------- USER PROFILES --------------------
export async function updateUserProfile(
  uid: string,
  updates: {
    username: string;
    fullName: string;
    country: string;
    photoURL?: string;
    phoneConsentForOrganizers?: boolean;
  }
): Promise<void> {
  const clean: Record<string, unknown> = {
    username: updates.username.trim().slice(0, 40),
    fullName: updates.fullName.trim().slice(0, 80),
    country: updates.country,
    updatedAt: serverTimestamp(),
  };
  if (updates.photoURL !== undefined) {
    clean.photoURL = updates.photoURL;
  }
  if (updates.phoneConsentForOrganizers !== undefined) {
    clean.phoneConsentForOrganizers = Boolean(updates.phoneConsentForOrganizers);
  }

  try {
    await updateDoc(doc(db, 'users', uid), clean);
    const lbRef = doc(db, 'leaderboard', uid);
    const lbSnap = await getDoc(lbRef);
    if (lbSnap.exists()) {
      await updateDoc(lbRef, {
        username: clean.username,
        country: clean.country,
        ...(updates.photoURL !== undefined ? { photoURL: updates.photoURL } : {}),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `users/${uid}`);
  }
}

export async function getUserProfile(
  uid: string,
  requesterUid?: string | null,
  isRequesterAdmin = false
): Promise<UserProfile | null> {
  // Only owner or Super Admin may read private users/{uid} documents (contains email/subscription data)
  const canReadPrivate = isRequesterAdmin || (Boolean(requesterUid) && requesterUid === uid);
  if (canReadPrivate) {
    try {
      const snap = await getDoc(doc(db, 'users', uid));
      if (!snap.exists()) return null;
      return { ...(snap.data() as UserProfile), uid: snap.id, id: snap.id };
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, `users/${uid}`);
    }
  }
  // Safe public profile projection from leaderboard (never exposes email, phone, or billing records)
  try {
    const pubSnap = await getDoc(doc(db, 'leaderboard', uid));
    if (!pubSnap.exists()) return null;
    const d = pubSnap.data() as Record<string, unknown>;
    return {
      uid: pubSnap.id,
      id: pubSnap.id,
      email: '',
      username: String(d.username || 'Player'),
      fullName: String(d.username || 'Player'),
      photoURL: String(d.photoURL || ''),
      country: String(d.country || 'Uganda'),
      playerId: String(d.playerId || ''),
      role: 'player',
      suspended: false,
      tournamentsPlayed: Number(d.tournamentsPlayed || 0),
      tournamentsWon: Number(d.tournamentsWon || 0),
      matchesPlayed: Number(d.matchesPlayed || 0),
      wins: Number(d.wins || 0),
      losses: Number(d.losses || 0),
      draws: Number(d.draws || 0),
      totalPoints: Number(d.totalPoints || 0),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `leaderboard/${uid}`);
  }
}

// -------------------- TOURNAMENTS --------------------
export async function createTournament(
  data: {
    name: string;
    description: string;
    format: TournamentFormat;
    maxParticipants: number | string;
    registrationDeadline: string;
    startDate: string;
    endDate?: string;
    logoUrl?: string;
    rules: string;
    region: string;
    visibility: 'public' | 'private';
    requireApproval: boolean;
    autoPublishOnMatch?: boolean;
    prizePoolUgx?: number;
    prizeSplit?: PrizeSplitId;
  },
  creatorProfile: UserProfile
): Promise<string> {
  const tournamentRef = doc(collection(db, 'tournaments'));
  const inviteCode = data.visibility === 'private' ? generateInviteCode() : '';

  const rawPrize = Math.round(Number(data.prizePoolUgx) || 0);
  if (rawPrize > 0 && (rawPrize < MIN_PRIZE_POOL_UGX || rawPrize > MAX_PRIZE_POOL_UGX)) {
    throw new Error(
      `Prize pool must be between UGX ${MIN_PRIZE_POOL_UGX.toLocaleString('en-UG')} and UGX ${MAX_PRIZE_POOL_UGX.toLocaleString('en-UG')}.`
    );
  }
  const hasPrize = rawPrize >= MIN_PRIZE_POOL_UGX;
  const prizeSplit: PrizeSplitId = data.prizeSplit === 'top_three' ? 'top_three' : 'winner_only';

  const trimmedLogo = (data.logoUrl || '').trim();
  let safeLogoUrl = '';
  if (trimmedLogo) {
    try {
      const parsed = new URL(trimmedLogo);
      if (parsed.protocol === 'https:') {
        safeLogoUrl = parsed.toString().slice(0, 500);
      }
    } catch {
      safeLogoUrl = '';
    }
  }

  const payload = {
    name: data.name.trim().slice(0, 100),
    description: data.description.trim().slice(0, 1500),
    format: data.format,
    maxParticipants: Math.max(2, Math.min(64, Number(data.maxParticipants))),
    registrationDeadline: data.registrationDeadline,
    startDate: data.startDate,
    endDate: (data.endDate || '').trim(),
    logoUrl: safeLogoUrl,
    rules: data.rules.trim().slice(0, 2500),
    region: data.region,
    visibility: data.visibility,
    inviteCode,
    requireApproval: Boolean(data.requireApproval),
    autoPublishOnMatch: Boolean(data.autoPublishOnMatch),
    status: 'Registration Open',
    creatorId: creatorProfile.uid,
    creatorName: creatorProfile.username,
    ownerOrganizerId: creatorProfile.uid,
    assignedManagers: [creatorProfile.uid],
    isSuspended: false,
    suspendedReason: '',
    participantCount: 0,
    fixturesGenerated: false,
    groupAssignments: [],
    knockoutGenerated: false,
    championId: null,
    championName: null,
    prizePoolUgx: hasPrize ? rawPrize : 0,
    prizeSplit,
    prizeStatus: hasPrize ? 'awaiting_deposit' : 'none',
    prizeDepositTxId: '',
    prizeLockedAt: null,
    prizePaidOutAt: null,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(tournamentRef, payload);
    return tournamentRef.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'tournaments');
  }
}

export async function updateTournament(
  tournamentId: string,
  updates: Partial<Omit<Tournament, 'id'>>,
  options?: { notifyParticipants?: boolean; updateSummary?: string }
): Promise<void> {
  try {
    await updateDoc(doc(db, 'tournaments', tournamentId), {
      ...updates,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `tournaments/${tournamentId}`);
  }

  if (options?.notifyParticipants) {
    try {
      const partSnap = await getDocs(
        query(
          collection(db, 'tournamentParticipants'),
          where('tournamentId', '==', tournamentId),
          limit(100)
        )
      );
      const recipients = partSnap.docs
        .map((d) => d.data() as TournamentParticipant)
        .filter((p) => p.status === 'approved' || p.status === 'pending')
        .map((p) => p.userId);
      const summary =
        options.updateSummary ||
        `Tournament details for ${updates.name || 'your tournament'} have been updated by the organizer.`;
      await notifyMany(recipients, () => ({
        title: 'Tournament Updated',
        message: summary,
        link: `/tournaments/${tournamentId}`,
        type: 'tournament',
      }));
    } catch {
      // Non-fatal: tournament update itself already succeeded
    }
  }
}

export async function getTournamentById(tournamentId: string): Promise<Tournament | null> {
  try {
    const snap = await getDoc(doc(db, 'tournaments', tournamentId));
    if (!snap.exists()) return null;
    return { id: snap.id, ...(snap.data() as Omit<Tournament, 'id'>) };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `tournaments/${tournamentId}`);
  }
}

// -------------------- JOINING & PARTICIPANTS --------------------
export async function joinTournament(
  tournament: Tournament,
  userProfile: UserProfile,
  enteredCode = '',
  options?: { sharePhone?: boolean }
): Promise<'pending'> {
  if (userProfile.suspended) {
    throw new Error('Your account is currently suspended from joining tournaments.');
  }

  if (tournament.isSuspended) {
    throw new Error('This tournament is temporarily suspended.');
  }

  if (tournament.status !== 'Registration Open') {
    throw new Error('Registration is not open for this tournament.');
  }

  if (tournament.registrationDeadline) {
    const deadlineEnd = new Date(`${tournament.registrationDeadline}T23:59:59`);
    if (!Number.isNaN(deadlineEnd.getTime()) && Date.now() > deadlineEnd.getTime()) {
      throw new Error('The registration deadline for this tournament has passed.');
    }
  }

  if (tournament.visibility === 'private') {
    if (!enteredCode || enteredCode.trim().toUpperCase() !== tournament.inviteCode) {
      throw new Error('Invalid private tournament invitation code.');
    }
  }

  const docId = `${tournament.id}_${userProfile.uid}`;
  const partRef = doc(db, 'tournamentParticipants', docId);
  const tRef = doc(db, 'tournaments', tournament.id);
  const sharePhone = Boolean(options?.sharePhone && userProfile.phoneNumber);

  // IMPORTANT: Players NEVER need an organizer free week or subscription to join a tournament.
  // Always create a PENDING APPROVAL request atomically inside a Firestore transaction.
  let liveTournamentName = tournament.name;
  let organizerIds: string[] = [
    tournament.creatorId,
    tournament.ownerOrganizerId || '',
    ...(tournament.assignedManagers || []),
  ].filter(Boolean);

  try {
    await runTransaction(db, async (tx) => {
      const [tSnap, existingSnap] = await Promise.all([tx.get(tRef), tx.get(partRef)]);
      if (!tSnap.exists()) {
        throw new Error('Tournament no longer exists.');
      }
      const liveT = tSnap.data() as Tournament;
      liveTournamentName = liveT.name || tournament.name;
      organizerIds = [
        liveT.creatorId,
        liveT.ownerOrganizerId || '',
        ...(liveT.assignedManagers || []),
      ].filter(Boolean);

      if (liveT.isSuspended) {
        throw new Error('This tournament is temporarily suspended.');
      }
      if (liveT.status !== 'Registration Open') {
        throw new Error('Registration is no longer open for this tournament.');
      }
      if (Number(liveT.participantCount || 0) >= Number(liveT.maxParticipants || 0)) {
        throw new Error('This tournament has reached full capacity.');
      }
      if (existingSnap.exists()) {
        const existingStatus = existingSnap.data()?.status;
        if (existingStatus === 'approved') {
          throw new Error('You are already an approved participant in this tournament.');
        }
        if (existingStatus === 'rejected') {
          throw new Error('Your previous join request was declined by the organizer.');
        }
        throw new Error('You already have a pending join request for this tournament.');
      }

      tx.set(partRef, {
        tournamentId: tournament.id,
        tournamentName: liveTournamentName,
        userId: userProfile.uid,
        username: userProfile.username,
        photoURL: userProfile.photoURL || '',
        country: userProfile.country,
        playerId: userProfile.playerId,
        status: 'pending',
        groupName: null,
        contactPhone: sharePhone ? String(userProfile.phoneNumber || '').slice(0, 24) : '',
        phoneConsent: sharePhone,
        joinedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });
  } catch (err) {
    if (
      err instanceof Error &&
      /already|no longer|full capacity|declined|suspended|pending/i.test(err.message)
    ) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, `tournamentParticipants/${docId}`);
  }

  // Notify the tournament organizer(s) and managers immediately (non-blocking)
  const uniqueOrganizers = Array.from(new Set(organizerIds)).filter((uid) => uid !== userProfile.uid);
  await Promise.allSettled([
    ...uniqueOrganizers.map((orgUid) =>
      createNotification({
        userId: orgUid,
        title: 'New Join Request',
        message: `${userProfile.username} requested to join ${liveTournamentName}. Open your Organizer Dashboard to accept or reject.`,
        link: `/organizer?tournament=${tournament.id}&tab=players`,
        type: 'tournament',
      })
    ),
    createNotification({
      userId: userProfile.uid,
      title: 'Join Request Submitted',
      message: `Your request to join ${liveTournamentName} is pending approval from the organizer.`,
      link: `/tournaments/${tournament.id}`,
      type: 'info',
    }),
  ]);

  return 'pending';
}

export async function updateParticipantStatus(
  tournament: Tournament,
  participantDoc: TournamentParticipant,
  nextStatus: 'approved' | 'rejected' | 'removed',
  actor?: { uid?: string; isAdmin?: boolean }
): Promise<void> {
  const partRef = doc(db, 'tournamentParticipants', participantDoc.id);
  const tRef = doc(db, 'tournaments', tournament.id);

  if (
    nextStatus === 'approved' &&
    actor?.uid &&
    !actor?.isAdmin &&
    actor.uid === participantDoc.userId
  ) {
    throw new Error('Organizers cannot self-approve their own join request.');
  }

  let didTransition = false;
  let liveTournamentName = tournament.name;

  try {
    await runTransaction(db, async (tx) => {
      const [tSnap, pSnap] = await Promise.all([tx.get(tRef), tx.get(partRef)]);
      if (!tSnap.exists()) {
        throw new Error('Tournament no longer exists.');
      }
      if (!pSnap.exists()) {
        throw new Error('Join request was not found or has already been removed.');
      }

      const liveT = tSnap.data() as Tournament;
      const liveP = pSnap.data() as TournamentParticipant;
      liveTournamentName = liveT.name || tournament.name;

      const currentStatus = liveP.status;
      const currentCount = Number(liveT.participantCount || 0);
      const maxCount = Number(liveT.maxParticipants || 0);

      if (nextStatus === 'approved') {
        if (currentStatus === 'approved') {
          return;
        }
        if (currentCount >= maxCount) {
          throw new Error('Tournament has reached maximum participant capacity.');
        }
        tx.update(partRef, {
          status: 'approved',
          reviewedBy: actor?.uid || null,
          reviewedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        tx.update(tRef, {
          participantCount: currentCount + 1,
          updatedAt: serverTimestamp(),
        });
        didTransition = true;
      } else if (nextStatus === 'rejected') {
        if (currentStatus === 'rejected') {
          return;
        }
        const wasApproved = currentStatus === 'approved';
        // Preserve rejected request history — NEVER deleteDoc on rejection!
        tx.update(partRef, {
          status: 'rejected',
          reviewedBy: actor?.uid || null,
          reviewedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        if (wasApproved) {
          tx.update(tRef, {
            participantCount: Math.max(0, currentCount - 1),
            updatedAt: serverTimestamp(),
          });
        }
        didTransition = true;
      } else if (nextStatus === 'removed') {
        const wasApproved = currentStatus === 'approved';
        tx.delete(partRef);
        if (wasApproved) {
          tx.update(tRef, {
            participantCount: Math.max(0, currentCount - 1),
            updatedAt: serverTimestamp(),
          });
        }
        didTransition = true;
      }
    });
  } catch (err) {
    if (
      err instanceof Error &&
      /capacity|no longer|not found|already|self-approve/i.test(err.message)
    ) {
      throw err;
    }
    handleFirestoreError(err, OperationType.UPDATE, `tournamentParticipants/${participantDoc.id}`);
  }

  if (!didTransition) return;

  if (nextStatus === 'approved') {
    await createNotification({
      userId: participantDoc.userId,
      title: 'Join Request Approved',
      message: `You have been accepted into ${liveTournamentName}! View fixtures and announcements now.`,
      link: `/tournaments/${tournament.id}`,
      type: 'success',
    }).catch(() => {});
  } else if (nextStatus === 'rejected') {
    await createNotification({
      userId: participantDoc.userId,
      title: 'Join Request Declined',
      message: `Your request to join ${liveTournamentName} was declined by the organizer.`,
      link: `/tournaments/${tournament.id}`,
      type: 'warning',
    }).catch(() => {});
  } else {
    await createNotification({
      userId: participantDoc.userId,
      title: 'Removed from Tournament',
      message: `You were removed from ${liveTournamentName} by the organizer.`,
      link: `/tournaments/${tournament.id}`,
      type: 'warning',
    }).catch(() => {});
  }
}

// -------------------- FIXTURE GENERATION & TOURNAMENT LIFECYCLE --------------------
export async function generateTournamentFixtures(tournament: Tournament): Promise<Match[]> {
  if (tournament.status === 'Ongoing' || tournament.status === 'Completed') {
    throw new Error('Cannot regenerate fixtures after the tournament has started.');
  }

  const partSnap = await getDocs(
    query(
      collection(db, 'tournamentParticipants'),
      where('tournamentId', '==', tournament.id),
      where('status', '==', 'approved'),
      limit(100)
    )
  );
  const participants = partSnap.docs.map(
    (d) => ({ id: d.id, ...(d.data() as Omit<TournamentParticipant, 'id'>) })
  );

  if (participants.length < 2) {
    throw new Error('At least 2 approved participants are required to generate fixtures.');
  }
  if (
    (tournament.format === 'Group Stage' ||
      tournament.format === 'Group Stage followed by Knockout') &&
    participants.length < 4
  ) {
    throw new Error('Group Stage formats require at least 4 approved participants.');
  }

  const oldMatchesSnap = await getDocs(
    query(collection(db, 'matches'), where('tournamentId', '==', tournament.id), limit(500))
  );
  const batch = writeBatch(db);
  oldMatchesSnap.docs.forEach((d) => batch.delete(d.ref));

  let generatedMatches: Match[] = [];
  let groupAssignments: { name: string; playerIds: string[] }[] = [];

  if (tournament.format === 'Knockout') {
    generatedMatches = generateKnockoutFixtures(tournament, participants);
  } else if (tournament.format === 'League') {
    generatedMatches = generateRoundRobinFixtures(tournament, participants, 'league');
  } else {
    const res = generateGroupStageFixtures(tournament, participants);
    generatedMatches = res.matches;
    groupAssignments = res.groupAssignments;

    groupAssignments.forEach((g) => {
      g.playerIds.forEach((uid) => {
        const pDoc = participants.find((p) => p.userId === uid);
        if (pDoc) {
          batch.update(doc(db, 'tournamentParticipants', pDoc.id), { groupName: g.name });
        }
      });
    });
  }

  generatedMatches.forEach((m) => {
    const mRef = doc(db, 'matches', m.id);
    batch.set(mRef, {
      ...m,
      organizerId: tournament.creatorId,
      resultStatus: m.isBye ? 'Verified' : 'Awaiting Results',
      reportingDeadline: '',
      submissionRound: 1,
      statsApplied: false,
      statsAppliedSnapshot: null,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  });

  batch.update(doc(db, 'tournaments', tournament.id), {
    fixturesGenerated: true,
    groupAssignments,
    status: tournament.status === 'Registration Open' ? 'Upcoming' : tournament.status,
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `tournaments/${tournament.id}`);
  }

  await notifyMany(
    participants.map((p) => p.userId),
    () => ({
      title: 'Fixtures Generated',
      message: `Fixtures have been generated for ${tournament.name}. Check your match schedule.`,
      link: `/tournaments/${tournament.id}`,
      type: 'info',
    })
  );

  return generatedMatches;
}

export async function startTournament(tournament: Tournament): Promise<void> {
  if (tournament.status === 'Ongoing' || tournament.status === 'Completed') {
    throw new Error('Tournament is already started or completed.');
  }

  if (!tournament.fixturesGenerated) {
    await generateTournamentFixtures(tournament);
  }

  const partSnap = await getDocs(
    query(
      collection(db, 'tournamentParticipants'),
      where('tournamentId', '==', tournament.id),
      where('status', '==', 'approved'),
      limit(100)
    )
  );
  const participants = partSnap.docs.map(
    (d) => ({ id: d.id, ...(d.data() as Omit<TournamentParticipant, 'id'>) })
  );

  const batch = writeBatch(db);
  batch.update(doc(db, 'tournaments', tournament.id), {
    status: 'Ongoing',
    updatedAt: serverTimestamp(),
  });

  participants.forEach((p) => {
    batch.update(doc(db, 'users', p.userId), {
      tournamentsPlayed: increment(1),
      lastUpdatedTournamentId: tournament.id,
      updatedAt: serverTimestamp(),
    });
    batch.set(
      doc(db, 'leaderboard', p.userId),
      {
        tournamentsPlayed: increment(1),
        lastUpdatedTournamentId: tournament.id,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
  });

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `tournaments/${tournament.id}`);
  }

  await notifyMany(
    participants.map((p) => p.userId),
    () => ({
      title: 'Tournament Started',
      message: `${tournament.name} has begun. View your assigned fixtures in the Match Centre.`,
      link: '/matches',
      type: 'success',
    })
  );
}

export async function advanceGroupToKnockout(tournament: Tournament): Promise<void> {
  if (tournament.format !== 'Group Stage followed by Knockout') {
    throw new Error('This action is only for Group Stage followed by Knockout tournaments.');
  }
  if (tournament.knockoutGenerated) {
    throw new Error('Knockout stage has already been generated.');
  }

  const [partSnap, matchSnap] = await Promise.all([
    getDocs(
      query(
        collection(db, 'tournamentParticipants'),
        where('tournamentId', '==', tournament.id),
        where('status', '==', 'approved'),
        limit(100)
      )
    ),
    getDocs(query(collection(db, 'matches'), where('tournamentId', '==', tournament.id), limit(500))),
  ]);

  const participants = partSnap.docs.map(
    (d) => ({ id: d.id, ...(d.data() as Omit<TournamentParticipant, 'id'>) })
  );
  const matches = matchSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Match, 'id'>) }));
  const groupMatches = matches.filter((m) => m.stage === 'group');

  if (groupMatches.some((m) => m.status !== 'Completed')) {
    throw new Error('All group stage matches must be completed before advancing to Knockout.');
  }

  const qualifiers: TournamentParticipant[] = [];
  (tournament.groupAssignments || []).forEach((g) => {
    const groupPlayers = participants.filter((p) => g.playerIds.includes(p.userId));
    const standings = calculateStandings(groupPlayers, groupMatches, g.name);
    standings.slice(0, 2).forEach((s) => {
      const found = participants.find((p) => p.userId === s.userId);
      if (found) qualifiers.push(found);
    });
  });

  if (qualifiers.length < 2) {
    throw new Error('Not enough qualified players for Knockout stage.');
  }

  const knockoutMatches = generateKnockoutFixtures(tournament, qualifiers);
  const batch = writeBatch(db);
  knockoutMatches.forEach((m) => {
    batch.set(doc(db, 'matches', m.id), {
      ...m,
      organizerId: tournament.creatorId,
      resultStatus: m.isBye ? 'Verified' : 'Awaiting Results',
      reportingDeadline: '',
      submissionRound: 1,
      statsApplied: false,
      statsAppliedSnapshot: null,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  });
  batch.update(doc(db, 'tournaments', tournament.id), {
    knockoutGenerated: true,
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `tournaments/${tournament.id}`);
  }

  await notifyMany(
    qualifiers.map((q) => q.userId),
    () => ({
      title: 'Knockout Stage Qualified',
      message: `You qualified for the Knockout Stage of ${tournament.name}.`,
      link: `/tournaments/${tournament.id}`,
      type: 'success',
    })
  );
}

export async function endTournament(tournament: Tournament): Promise<void> {
  const [partSnap, matchSnap] = await Promise.all([
    getDocs(
      query(
        collection(db, 'tournamentParticipants'),
        where('tournamentId', '==', tournament.id),
        where('status', '==', 'approved'),
        limit(100)
      )
    ),
    getDocs(query(collection(db, 'matches'), where('tournamentId', '==', tournament.id), limit(500))),
  ]);

  const participants = partSnap.docs.map(
    (d) => ({ id: d.id, ...(d.data() as Omit<TournamentParticipant, 'id'>) })
  );
  const matches = matchSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Match, 'id'>) }));

  let championId = tournament.championId || null;
  let championName = tournament.championName || null;

  if (!championId) {
    if (tournament.format === 'League') {
      const table = calculateStandings(participants, matches);
      if (table[0]) {
        championId = table[0].userId;
        championName = table[0].username;
      }
    } else {
      const finalMatch = matches
        .filter((m) => m.stage === 'knockout' && m.round === 'Final' && m.status === 'Completed')
        .pop();
      if (finalMatch?.winnerId) {
        championId = finalMatch.winnerId;
        championName = finalMatch.winnerName;
      } else {
        const table = calculateStandings(participants, matches);
        if (table[0]) {
          championId = table[0].userId;
          championName = table[0].username;
        }
      }
    }
  }

  const hasLockedPrize =
    (tournament.prizePoolUgx || 0) >= MIN_PRIZE_POOL_UGX &&
    tournament.prizeStatus === 'funded_locked';

  const batch = writeBatch(db);
  batch.update(doc(db, 'tournaments', tournament.id), {
    status: 'Completed',
    championId,
    championName,
    ...(hasLockedPrize ? { prizeStatus: 'payout_pending' } : {}),
    updatedAt: serverTimestamp(),
  });

  if (championId) {
    batch.update(doc(db, 'users', championId), {
      tournamentsWon: increment(1),
      lastUpdatedTournamentId: tournament.id,
      updatedAt: serverTimestamp(),
    });
    batch.set(
      doc(db, 'leaderboard', championId),
      {
        tournamentsWon: increment(1),
        lastUpdatedTournamentId: tournament.id,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
  }

  // Automatically create immutable prize payout ticket(s) for funded tournaments
  const payoutWinners: { rank: 1 | 2 | 3; userId: string; username: string; amountUgx: number }[] = [];
  if (hasLockedPrize && tournament.prizePoolUgx) {
    const tiers = calculatePrizeBreakdown(
      tournament.prizePoolUgx,
      tournament.prizeSplit === 'top_three' ? 'top_three' : 'winner_only'
    );
    const orderedCandidates: { userId: string; username: string }[] = [];
    if (championId && championName) {
      orderedCandidates.push({ userId: championId, username: championName });
    }

    // Determine runner-up and 3rd place from knockout Final / standings
    const finalMatch = matches
      .filter((m) => m.stage === 'knockout' && m.round === 'Final' && m.status === 'Completed')
      .pop();
    if (finalMatch && finalMatch.winnerId) {
      const runnerUpId =
        finalMatch.winnerId === finalMatch.player1Id ? finalMatch.player2Id : finalMatch.player1Id;
      const runnerUpName =
        finalMatch.winnerId === finalMatch.player1Id ? finalMatch.player2Name : finalMatch.player1Name;
      if (runnerUpId && !orderedCandidates.some((c) => c.userId === runnerUpId)) {
        orderedCandidates.push({ userId: runnerUpId, username: runnerUpName });
      }
    }

    const overallTable = calculateStandings(participants, matches);
    overallTable.forEach((row) => {
      if (!orderedCandidates.some((c) => c.userId === row.userId)) {
        orderedCandidates.push({ userId: row.userId, username: row.username });
      }
    });

    tiers.forEach((tier, idx) => {
      const winner = orderedCandidates[idx];
      if (!winner) return;
      const payoutRef = doc(db, 'prizePayouts', `${tournament.id}_rank_${tier.rank}`);
      batch.set(payoutRef, {
        tournamentId: tournament.id,
        tournamentName: tournament.name.slice(0, 100),
        winnerId: winner.userId,
        winnerName: winner.username.slice(0, 40),
        rank: tier.rank,
        amountUgx: tier.amountUgx,
        payoutPhone: '',
        payoutName: '',
        payoutTxId: '',
        status: 'awaiting_claim',
        adminNote: '',
        paidBy: null,
        paidAt: null,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      payoutWinners.push({
        rank: tier.rank,
        userId: winner.userId,
        username: winner.username,
        amountUgx: tier.amountUgx,
      });
    });
  }

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `tournaments/${tournament.id}`);
  }

  await notifyMany(
    participants.map((p) => p.userId),
    () => ({
      title: 'Tournament Completed',
      message: championName
        ? `${tournament.name} has concluded. Champion: ${championName}.`
        : `${tournament.name} has been completed.`,
      link: `/tournaments/${tournament.id}`,
      type: 'info',
    })
  );

  if (payoutWinners.length > 0) {
    await Promise.all(
      payoutWinners.map((w) =>
        createNotification({
          userId: w.userId,
          title: 'Prize Payout Ready to Claim',
          message: `Congrats! You placed #${w.rank} in ${tournament.name}. Open the tournament page to enter your MTN MoMo number privately to receive UGX ${w.amountUgx.toLocaleString('en-UG')}.`,
          link: `/tournaments/${tournament.id}`,
          type: 'success',
        })
      )
    );
  }
}

// -------------------- MATCH RESULT SUBMISSION & VERIFICATION --------------------
export async function submitMatchResult({
  match,
  submittedByUser,
  player1Score,
  player2Score,
  penaltyWinnerId = null,
  comments = '',
  entryMethod = 'manual',
  extractedSummary = '',
  screenshotConfidence,
}: {
  match: Match;
  submittedByUser: UserProfile;
  player1Score: number;
  player2Score: number;
  penaltyWinnerId?: string | null;
  comments?: string;
  entryMethod?: 'manual' | 'screenshot_scan';
  extractedSummary?: string;
  screenshotConfidence?: 'high' | 'medium' | 'low';
}): Promise<{ outcome: 'waiting_opponent' | 'matched' | 'mismatch' | 'sent_to_organizer' }> {
  if (![match.player1Id, match.player2Id].includes(submittedByUser.uid)) {
    throw new Error('You are not a participant in this match.');
  }
  if (match.status === 'Completed') {
    throw new Error('This match has already been verified and completed.');
  }

  const s1 = Number(player1Score);
  const s2 = Number(player2Score);
  if (!Number.isInteger(s1) || !Number.isInteger(s2) || s1 < 0 || s2 < 0 || s1 > 99 || s2 > 99) {
    throw new Error('Scores must be whole numbers between 0 and 99.');
  }
  if (match.stage === 'knockout' && s1 === s2 && !penaltyWinnerId) {
    throw new Error('Knockout matches require a winner. Select the penalty shootout winner.');
  }

  const opponentId = submittedByUser.uid === match.player1Id ? match.player2Id : match.player1Id;
  const resolvedPen = s1 === s2 ? penaltyWinnerId : null;

  // Check existing submissions for this match so we can compare both players' scores
  const existingSnap = await getDocs(
    query(collection(db, 'matchResults'), where('matchId', '==', match.id), limit(20))
  );
  const activeResults = existingSnap.docs
    .map((d) => ({ id: d.id, ...(d.data() as Omit<MatchResult, 'id'>) }))
    .filter((r) => r.status !== 'Rejected' && r.status !== 'Approved');

  const alreadySubmittedByMe = activeResults.some((r) => r.submittedBy === submittedByUser.uid);
  if (alreadySubmittedByMe) {
    throw new Error('You have already submitted a score for this match. Wait for organizer review.');
  }

  const opponentSubmission = activeResults.find((r) => r.submittedBy === opponentId) || null;
  const resultRef = doc(collection(db, 'matchResults'));

  // Determine tournament organizer so we can notify them directly
  let creatorId: string | null = null;
  try {
    const tSnap = await getDoc(doc(db, 'tournaments', match.tournamentId));
    if (tSnap.exists()) {
      creatorId = (tSnap.data() as Tournament).creatorId || null;
    }
  } catch {
    creatorId = null;
  }

  let outcome: 'waiting_opponent' | 'matched' | 'mismatch' | 'sent_to_organizer' =
    entryMethod === 'screenshot_scan' ? 'sent_to_organizer' : 'waiting_opponent';

  try {
    if (opponentSubmission) {
      const sameScore =
        opponentSubmission.player1Score === s1 &&
        opponentSubmission.player2Score === s2 &&
        (opponentSubmission.penaltyWinnerId || null) === (resolvedPen || null);

      const batch = writeBatch(db);
      if (sameScore) {
        outcome = 'matched';
        batch.set(resultRef, {
          matchId: match.id,
          tournamentId: match.tournamentId,
          tournamentName: match.tournamentName,
          player1Id: match.player1Id,
          player1Name: match.player1Name,
          player2Id: match.player2Id,
          player2Name: match.player2Name,
          player1Score: s1,
          player2Score: s2,
          penaltyWinnerId: resolvedPen,
          entryMethod,
          ...(extractedSummary ? { extractedSummary: extractedSummary.slice(0, 240) } : {}),
          ...(screenshotConfidence ? { screenshotConfidence } : {}),
          comments: comments.trim().slice(0, 600),
          submittedBy: submittedByUser.uid,
          submittedByName: submittedByUser.username,
          opponentConfirmation: 'confirmed',
          disputeReason: '',
          status: 'Awaiting Verification',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        batch.update(doc(db, 'matchResults', opponentSubmission.id), {
          opponentConfirmation: 'confirmed',
          disputeReason: '',
          status: 'Awaiting Verification',
          updatedAt: serverTimestamp(),
        });

        batch.update(doc(db, 'matches', match.id), {
          status: 'Awaiting Verification',
          latestResultId: resultRef.id,
          player1Score: s1,
          player2Score: s2,
          penaltyWinnerId: resolvedPen,
          scoresMatched: true,
          updatedAt: serverTimestamp(),
        });
      } else {
        outcome = 'mismatch';
        const reason = `Score mismatch: ${opponentSubmission.submittedByName} submitted ${opponentSubmission.player1Score}-${opponentSubmission.player2Score}, while ${submittedByUser.username} submitted ${s1}-${s2}.`;
        batch.set(resultRef, {
          matchId: match.id,
          tournamentId: match.tournamentId,
          tournamentName: match.tournamentName,
          player1Id: match.player1Id,
          player1Name: match.player1Name,
          player2Id: match.player2Id,
          player2Name: match.player2Name,
          player1Score: s1,
          player2Score: s2,
          penaltyWinnerId: resolvedPen,
          entryMethod,
          ...(extractedSummary ? { extractedSummary: extractedSummary.slice(0, 240) } : {}),
          ...(screenshotConfidence ? { screenshotConfidence } : {}),
          comments: comments.trim().slice(0, 600),
          submittedBy: submittedByUser.uid,
          submittedByName: submittedByUser.username,
          opponentConfirmation: 'disputed',
          disputeReason: reason,
          status: 'Disputed',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        batch.update(doc(db, 'matchResults', opponentSubmission.id), {
          opponentConfirmation: 'disputed',
          disputeReason: reason,
          status: 'Disputed',
          updatedAt: serverTimestamp(),
        });

        batch.update(doc(db, 'matches', match.id), {
          status: 'Disputed',
          latestResultId: resultRef.id,
          scoresMatched: false,
          updatedAt: serverTimestamp(),
        });
      }

      await batch.commit();
    } else {
      await setDoc(resultRef, {
        matchId: match.id,
        tournamentId: match.tournamentId,
        tournamentName: match.tournamentName,
        player1Id: match.player1Id,
        player1Name: match.player1Name,
        player2Id: match.player2Id,
        player2Name: match.player2Name,
        player1Score: s1,
        player2Score: s2,
        penaltyWinnerId: resolvedPen,
        entryMethod,
        ...(extractedSummary ? { extractedSummary: extractedSummary.slice(0, 240) } : {}),
        ...(screenshotConfidence ? { screenshotConfidence } : {}),
        comments: comments.trim().slice(0, 600),
        submittedBy: submittedByUser.uid,
        submittedByName: submittedByUser.username,
        opponentConfirmation: 'pending',
        disputeReason: '',
        status: 'Awaiting Verification',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      await updateDoc(doc(db, 'matches', match.id), {
        status: 'Awaiting Verification',
        latestResultId: resultRef.id,
        player1Score: s1,
        player2Score: s2,
        penaltyWinnerId: resolvedPen,
        scoresMatched: null,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'matchResults');
  }

  // Send notifications based on outcome
  if (outcome === 'matched') {
    await notifyMany([opponentId, creatorId], (uid) => ({
      title: uid === creatorId ? 'Scores Matched — Ready to Approve' : 'Scores Matched!',
      message: `${match.player1Name} ${s1} - ${s2} ${match.player2Name} (${match.tournamentName}). Both players submitted identical scores.`,
      link: `/matches/${match.id}`,
      type: 'success',
    }));
  } else if (outcome === 'mismatch') {
    await notifyMany([opponentId, creatorId], () => ({
      title: 'Score Mismatch Detected',
      message: `Players submitted different scores for ${match.player1Name} vs ${match.player2Name} (${match.tournamentName}). Organizer review needed.`,
      link: `/matches/${match.id}`,
      type: 'warning',
    }));
  } else if (outcome === 'sent_to_organizer') {
    await notifyMany([opponentId, creatorId], (uid) => ({
      title:
        uid === creatorId
          ? 'Screenshot Score Ready for Approval'
          : 'Opponent Scanned Match Score',
      message: `${submittedByUser.username} scanned a full-time screenshot for ${match.tournamentName}. Extracted score: ${match.player1Name} ${s1} - ${s2} ${match.player2Name}.`,
      link: `/matches/${match.id}`,
      type: uid === creatorId ? 'info' : 'warning',
    }));
  } else if (opponentId) {
    await createNotification({
      userId: opponentId,
      title: 'Match Score Submitted',
      message: `${submittedByUser.username} entered ${s1} - ${s2} for ${match.tournamentName}. Submit the matching score (or scan your screenshot) to verify.`,
      link: `/matches/${match.id}`,
      type: 'warning',
    });
  }

  return { outcome };
}

export async function opponentRespondToResult({
  match,
  resultDoc,
  responder,
  action,
  reason = '',
}: {
  match: Match;
  resultDoc: MatchResult;
  responder: UserProfile;
  action: 'confirm' | 'dispute';
  reason?: string;
}): Promise<void> {
  const opponentId = resultDoc.submittedBy === match.player1Id ? match.player2Id : match.player1Id;
  if (responder.uid !== opponentId) {
    throw new Error('Only the opponent can confirm or dispute this submission.');
  }

  let creatorId: string | null = null;
  try {
    const tSnap = await getDoc(doc(db, 'tournaments', match.tournamentId));
    if (tSnap.exists()) {
      creatorId = (tSnap.data() as Tournament).creatorId || null;
    }
  } catch {
    creatorId = null;
  }

  if (action === 'confirm') {
    try {
      await updateDoc(doc(db, 'matchResults', resultDoc.id), {
        opponentConfirmation: 'confirmed',
        updatedAt: serverTimestamp(),
      });
      await updateDoc(doc(db, 'matches', match.id), {
        scoresMatched: true,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `matchResults/${resultDoc.id}`);
    }
    await notifyMany([resultDoc.submittedBy, creatorId], (uid) => ({
      title: uid === creatorId ? 'Confirmed Score Ready to Approve' : 'Opponent Confirmed Result',
      message: `${responder.username} confirmed ${match.player1Name} ${resultDoc.player1Score} - ${resultDoc.player2Score} ${match.player2Name}. Ready for organizer approval.`,
      link: `/matches/${match.id}`,
      type: 'info',
    }));
  } else {
    if (!reason.trim()) {
      throw new Error('Please provide a reason for disputing the match result.');
    }
    try {
      await updateDoc(doc(db, 'matchResults', resultDoc.id), {
        opponentConfirmation: 'disputed',
        disputeReason: reason.trim().slice(0, 600),
        status: 'Disputed',
        updatedAt: serverTimestamp(),
      });
      await updateDoc(doc(db, 'matches', match.id), {
        status: 'Disputed',
        scoresMatched: false,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `matchResults/${resultDoc.id}`);
    }
    await notifyMany([resultDoc.submittedBy, creatorId], () => ({
      title: 'Match Result Disputed',
      message: `${responder.username} disputed the submitted result in ${match.tournamentName}.`,
      link: `/matches/${match.id}`,
      type: 'warning',
    }));
  }
}

export async function approveOrResolveMatchResult({
  match,
  resultDoc,
  finalScore1,
  finalScore2,
  penaltyWinnerId = null,
  reviewerProfile,
}: {
  match: Match;
  resultDoc: MatchResult | null;
  finalScore1: number | string;
  finalScore2: number | string;
  penaltyWinnerId?: string | null;
  reviewerProfile: UserProfile;
}): Promise<void> {
  if (match.status === 'Completed') {
    throw new Error('This match has already been verified and completed.');
  }

  const s1 = Number(finalScore1);
  const s2 = Number(finalScore2);
  if (Number.isNaN(s1) || Number.isNaN(s2) || s1 < 0 || s2 < 0) {
    throw new Error('Scores must be valid non-negative numbers.');
  }
  if (match.stage === 'knockout' && s1 === s2 && !penaltyWinnerId) {
    throw new Error('Knockout matches must have a winner.');
  }

  let winnerId: string | null = null;
  let winnerName: string | null = null;
  if (s1 > s2) {
    winnerId = match.player1Id;
    winnerName = match.player1Name;
  } else if (s2 > s1) {
    winnerId = match.player2Id;
    winnerName = match.player2Name;
  } else if (penaltyWinnerId) {
    winnerId = penaltyWinnerId;
    winnerName = penaltyWinnerId === match.player1Id ? match.player1Name : match.player2Name;
  }

  const existingSnap = await getDocs(
    query(collection(db, 'matchResults'), where('matchId', '==', match.id), limit(20))
  );

  const batch = writeBatch(db);

  batch.update(doc(db, 'matches', match.id), {
    player1Score: s1,
    player2Score: s2,
    penaltyWinnerId: s1 === s2 ? penaltyWinnerId : null,
    winnerId,
    winnerName,
    status: 'Completed',
    verifiedBy: reviewerProfile.uid,
    updatedAt: serverTimestamp(),
  });

  if (existingSnap.empty && resultDoc) {
    batch.update(doc(db, 'matchResults', resultDoc.id), {
      player1Score: s1,
      player2Score: s2,
      status: 'Approved',
      reviewedBy: reviewerProfile.uid,
      updatedAt: serverTimestamp(),
    });
  } else {
    existingSnap.docs.forEach((d) => {
      const rData = d.data() as MatchResult;
      if (rData.status !== 'Rejected') {
        batch.update(d.ref, {
          status: 'Approved',
          reviewedBy: reviewerProfile.uid,
          updatedAt: serverTimestamp(),
        });
      }
    });
  }

  if (match.nextMatchId && winnerId) {
    const slotFields =
      match.nextMatchSlot === 'player1'
        ? {
            player1Id: winnerId,
            player1Name: winnerName,
            player1Avatar: winnerId === match.player1Id ? match.player1Avatar || '' : match.player2Avatar || '',
          }
        : {
            player2Id: winnerId,
            player2Name: winnerName,
            player2Avatar: winnerId === match.player1Id ? match.player1Avatar || '' : match.player2Avatar || '',
          };
    batch.update(doc(db, 'matches', match.nextMatchId), {
      ...slotFields,
      updatedAt: serverTimestamp(),
    });
  } else if (match.stage === 'knockout' && match.round === 'Final' && winnerId) {
    batch.update(doc(db, 'tournaments', match.tournamentId), {
      championId: winnerId,
      championName: winnerName,
      updatedAt: serverTimestamp(),
    });
  }

  const p1Points = winnerId === match.player1Id ? 3 : s1 === s2 ? 1 : 0;
  const p2Points = winnerId === match.player2Id ? 3 : s1 === s2 ? 1 : 0;

  const p1Update = {
    matchesPlayed: increment(1),
    wins: increment(winnerId === match.player1Id ? 1 : 0),
    losses: increment(winnerId === match.player2Id ? 1 : 0),
    draws: increment(!winnerId && s1 === s2 ? 1 : 0),
    totalPoints: increment(p1Points),
    lastUpdatedTournamentId: match.tournamentId,
    updatedAt: serverTimestamp(),
  };

  const p2Update = {
    matchesPlayed: increment(1),
    wins: increment(winnerId === match.player2Id ? 1 : 0),
    losses: increment(winnerId === match.player1Id ? 1 : 0),
    draws: increment(!winnerId && s1 === s2 ? 1 : 0),
    totalPoints: increment(p2Points),
    lastUpdatedTournamentId: match.tournamentId,
    updatedAt: serverTimestamp(),
  };

  if (match.player1Id) {
    batch.update(doc(db, 'users', match.player1Id), p1Update);
    batch.set(doc(db, 'leaderboard', match.player1Id), p1Update, { merge: true });
  }
  if (match.player2Id) {
    batch.update(doc(db, 'users', match.player2Id), p2Update);
    batch.set(doc(db, 'leaderboard', match.player2Id), p2Update, { merge: true });
  }

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `matches/${match.id}`);
  }

  await notifyMany([match.player1Id, match.player2Id], () => ({
    title: 'Match Result Approved',
    message: `Verified score for ${match.tournamentName}: ${match.player1Name} ${s1} - ${s2} ${match.player2Name}.`,
    link: `/matches/${match.id}`,
    type: 'success',
  }));
}

export async function rejectMatchResult({
  match,
  resultDoc,
  reason = 'Incorrect or mismatched score submission',
}: {
  match: Match;
  resultDoc: MatchResult | null;
  reason?: string;
}): Promise<void> {
  try {
    const existingSnap = await getDocs(
      query(collection(db, 'matchResults'), where('matchId', '==', match.id), limit(20))
    );
    const batch = writeBatch(db);
    if (existingSnap.empty && resultDoc) {
      batch.update(doc(db, 'matchResults', resultDoc.id), {
        status: 'Rejected',
        disputeReason: reason,
        updatedAt: serverTimestamp(),
      });
    } else {
      existingSnap.docs.forEach((d) => {
        const rData = d.data() as MatchResult;
        if (rData.status !== 'Rejected') {
          batch.update(d.ref, {
            status: 'Rejected',
            disputeReason: reason,
            updatedAt: serverTimestamp(),
          });
        }
      });
    }

    batch.update(doc(db, 'matches', match.id), {
      status: 'In Progress',
      player1Score: null,
      player2Score: null,
      penaltyWinnerId: null,
      scoresMatched: null,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `matches/${match.id}`);
  }

  await notifyMany([match.player1Id, match.player2Id], () => ({
    title: 'Match Submission Rejected',
    message: `Submission for ${match.player1Name} vs ${match.player2Name} was rejected (${reason}). Both players may resubmit.`,
    link: `/matches/${match.id}`,
    type: 'warning',
  }));
}

export async function generateOrRefreshMatchCode(
  match: Match,
  actorUid: string
): Promise<string> {
  const newCode = generateDlsMatchCode();
  try {
    await updateDoc(doc(db, 'matches', match.id), {
      dlsRoomCode: newCode,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `matches/${match.id}`);
  }

  const recipients = [match.player1Id, match.player2Id].filter(
    (uid): uid is string => Boolean(uid && uid !== actorUid)
  );
  if (recipients.length > 0) {
    await notifyMany(recipients, () => ({
      title: 'DLS Match Code Ready',
      message: `Your 5-letter DLS Friend Match code for ${match.player1Name} vs ${match.player2Name} is ${newCode}.`,
      link: `/matches/${match.id}`,
      type: 'info',
    }));
  }

  return newCode;
}

export async function requestMtnPaymentInstructions({
  userProfile,
  plan,
}: {
  userProfile: UserProfile;
  plan: PaidPlanId;
}): Promise<void> {
  const planDef = PAID_PLANS[plan];
  const adminSnap = await getDocs(
    query(collection(db, 'users'), where('role', '==', 'admin'), limit(10))
  );
  if (adminSnap.empty) {
    throw new Error('No administrator is available right now. Please try again shortly.');
  }
  await notifyMany(
    adminSnap.docs.map((d) => d.id),
    () => ({
      title: 'MTN Payment Details Requested',
      message: `${userProfile.username} (${userProfile.email}) requested private MTN Mobile Money payment details for ${planDef.name} (UGX ${planDef.amountUgx.toLocaleString('en-UG')}).`,
      link: `/profile/${userProfile.uid}`,
      type: 'info',
    })
  );
}

// -------------------- SUBSCRIPTIONS & MTN MOBILE MONEY PAYMENTS --------------------
export async function activateFreeTrial(
  userProfile: UserProfile
): Promise<{ activatedAt: Date; expiresAt: Date; deviceId: string }> {
  if (userProfile.email?.toLowerCase() === 'projectict81@gmail.com') {
    throw new Error('Super Admin accounts already have full organizer access.');
  }

  // 1. Check permanent immutable Firestore organizerTrials record first
  const trialRef = doc(db, 'organizerTrials', userProfile.uid);
  const existingTrialSnap = await getDoc(trialRef);
  if (existingTrialSnap.exists()) {
    const existingData = existingTrialSnap.data();
    const exp = existingData?.expiresAt?.toDate
      ? existingData.expiresAt.toDate()
      : existingData?.expiresAt
        ? new Date(existingData.expiresAt)
        : null;
    if (exp && exp.getTime() > Date.now()) {
      const act = existingData?.activatedAt?.toDate
        ? existingData.activatedAt.toDate()
        : new Date(exp.getTime() - 7 * 24 * 60 * 60 * 1000);
      return {
        activatedAt: act,
        expiresAt: exp,
        deviceId: String(existingData?.deviceId || 'verified'),
      };
    }
    throw new Error(
      'Your one-time 7-day Organizer Free Week has already been used and has expired. Subscribe with a Weekly or Monthly Organizer Pass to keep hosting.'
    );
  }

  // 2. Enforce atomic One Device — One 7-Day Free Trial check on Express server
  const claim = await claimServerFreeTrial();
  if (!claim.ok || !claim.expiresAt) {
    throw new Error(claim.error || 'This device is not eligible for another free week.');
  }

  const activatedDate = claim.trialActivatedAt ? new Date(claim.trialActivatedAt) : new Date();
  const expiresDate = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

  // 3. Persist permanently in immutable Firestore organizerTrials/{uid} (enforced with request.time)
  try {
    await setDoc(trialRef, {
      uid: userProfile.uid,
      status: 'active',
      trialDays: 7,
      activatedAt: serverTimestamp(),
      expiresAt: Timestamp.fromDate(expiresDate),
      deviceId: String(claim.deviceId || 'verified').slice(0, 80),
      source: 'organizer_free_week',
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    // If document already existed due to race condition, surface clean message
    const afterRace = await getDoc(trialRef).catch(() => null);
    if (afterRace && afterRace.exists()) {
      const data = afterRace.data();
      const exp = data?.expiresAt?.toDate ? data.expiresAt.toDate() : expiresDate;
      const act = data?.activatedAt?.toDate ? data.activatedAt.toDate() : activatedDate;
      if (exp.getTime() > Date.now()) {
        return { activatedAt: act, expiresAt: exp, deviceId: String(data?.deviceId || 'verified') };
      }
      throw new Error('Your one-time 7-day Organizer Free Week has already been used.');
    }
    handleFirestoreError(err, OperationType.CREATE, `organizerTrials/${userProfile.uid}`);
  }

  await createNotification({
    userId: userProfile.uid,
    title: 'Organizer Free Week Activated',
    message:
      'Your 7-day Organizer Starter Free Week is now active! You can create tournaments and manage player requests immediately.',
    link: '/organizer',
    type: 'success',
  }).catch(() => {});

  return {
    activatedAt: activatedDate,
    expiresAt: expiresDate,
    deviceId: String(claim.deviceId || 'verified'),
  };
}

export async function submitSubscriptionPayment({
  userProfile,
  plan,
  senderPhone,
  transactionId,
  note = '',
}: {
  userProfile: UserProfile;
  plan: PaidPlanId;
  senderPhone: string;
  transactionId: string;
  note?: string;
}): Promise<string> {
  const planDef = PAID_PLANS[plan];
  const cleanPhone = normalizePhone(senderPhone);
  const cleanTxId = normalizeTransactionId(transactionId);

  if (!isValidMtnPhone(cleanPhone)) {
    throw new Error('Enter a valid MTN Uganda phone number (e.g. 07XXXXXXXX or +2567XXXXXXXX).');
  }
  if (!isValidTransactionId(cleanTxId)) {
    throw new Error('Enter a valid MTN Mobile Money Transaction ID from your SMS receipt.');
  }

  // Atomic global deduplication & idempotency check on server before writing to Firestore
  await reservePaymentReference({
    transactionId: cleanTxId,
    kind: 'subscription',
    amountUgx: planDef.amountUgx,
    idempotencyKey: `sub_${userProfile.uid}_${cleanTxId}`,
  });

  // Prevent submitting the same Transaction ID twice from this account in Firestore as well
  const existingMineSnap = await getDocs(
    query(
      collection(db, 'subscriptionPayments'),
      where('userId', '==', userProfile.uid),
      limit(50)
    )
  );
  const duplicate = existingMineSnap.docs.some((d) => {
    const data = d.data() as SubscriptionPayment;
    return data.transactionId === cleanTxId && data.status !== 'rejected';
  });
  if (duplicate) {
    throw new Error('You have already submitted this MTN Transaction ID.');
  }

  const paymentRef = doc(collection(db, 'subscriptionPayments'));
  try {
    await setDoc(paymentRef, {
      userId: userProfile.uid,
      username: (userProfile.username || 'Player').slice(0, 40),
      userEmail: (userProfile.email || '').slice(0, 120),
      plan,
      amountUgx: planDef.amountUgx,
      durationDays: planDef.durationDays,
      mtnReceiver: MTN_PAYMENT_CHANNEL_ID,
      senderPhone: cleanPhone,
      transactionId: cleanTxId,
      note: note.trim().slice(0, 200),
      status: 'pending',
      adminNote: '',
      reviewedBy: null,
      reviewedAt: null,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'subscriptionPayments');
  }

  // Notify player and platform admins
  await createNotification({
    userId: userProfile.uid,
    title: 'MTN Payment Submitted',
    message: `Your ${planDef.name} request (UGX ${planDef.amountUgx.toLocaleString('en-UG')}, Ref: ${cleanTxId}) is awaiting admin verification.`,
    link: '/subscription',
    type: 'info',
  });

  try {
    const adminSnap = await getDocs(
      query(collection(db, 'users'), where('role', '==', 'admin'), limit(10))
    );
    if (!adminSnap.empty) {
      await notifyMany(
        adminSnap.docs.map((d) => d.id),
        () => ({
          title: 'New MTN Subscription Payment',
          message: `${userProfile.username} submitted UGX ${planDef.amountUgx.toLocaleString('en-UG')} for ${planDef.name} (Tx: ${cleanTxId}).`,
          link: '/admin',
          type: 'warning',
        })
      );
    }
  } catch {
    // Non-fatal if admin lookup fails
  }

  return paymentRef.id;
}

export async function reviewSubscriptionPayment({
  payment,
  reviewerProfile,
  decision,
  adminNote = '',
}: {
  payment: SubscriptionPayment;
  reviewerProfile: UserProfile;
  decision: 'approved' | 'rejected';
  adminNote?: string;
}): Promise<void> {
  if (payment.status !== 'pending') {
    throw new Error('This payment request has already been reviewed.');
  }

  const batch = writeBatch(db);
  batch.update(doc(db, 'subscriptionPayments', payment.id), {
    status: decision,
    adminNote: adminNote.trim().slice(0, 300),
    reviewedBy: reviewerProfile.uid,
    reviewedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  let newExpiry: Date | null = null;
  if (decision === 'approved') {
    const targetSnap = await getDoc(doc(db, 'users', payment.userId));
    if (!targetSnap.exists()) {
      throw new Error('Player account no longer exists.');
    }
    const targetUser = targetSnap.data() as UserProfile;
    const currentExpiry = getSubscriptionExpiryDate(targetUser);
    const nowMs = Date.now();
    const baseMs =
      targetUser.subscriptionStatus === 'active' &&
      currentExpiry &&
      currentExpiry.getTime() > nowMs
        ? currentExpiry.getTime()
        : nowMs;
    newExpiry = new Date(baseMs + payment.durationDays * 24 * 60 * 60 * 1000);

    batch.update(doc(db, 'users', payment.userId), {
      subscriptionPlan: payment.plan,
      subscriptionStatus: 'active',
      subscriptionExpiresAt: Timestamp.fromDate(newExpiry),
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `subscriptionPayments/${payment.id}`);
  }

  if (decision === 'rejected') {
    await releaseRejectedTxReference(payment.transactionId);
  }

  const planLabel = PAID_PLANS[payment.plan]?.name || payment.plan;
  await createNotification({
    userId: payment.userId,
    title: decision === 'approved' ? 'Subscription Activated' : 'MTN Payment Rejected',
    message:
      decision === 'approved'
        ? `Your ${planLabel} (Tx: ${payment.transactionId}) has been approved${newExpiry ? ` until ${newExpiry.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}` : ''}.`
        : `Your ${planLabel} payment (Tx: ${payment.transactionId}) was rejected${adminNote.trim() ? `: ${adminNote.trim()}` : '. Please check your transaction ID and try again.'}`,
    link: '/subscription',
    type: decision === 'approved' ? 'success' : 'warning',
  });
}

// -------------------- PRIVATE ADMIN REPLY & GENERAL REQUESTS --------------------
export async function requestMtnDetailsPrivate({
  userProfile,
  purpose,
  amountUgx,
  link = '/notifications',
}: {
  userProfile: UserProfile;
  purpose: string;
  amountUgx?: number;
  link?: string;
}): Promise<void> {
  const adminSnap = await getDocs(
    query(collection(db, 'users'), where('role', '==', 'admin'), limit(10))
  );
  if (adminSnap.empty) {
    throw new Error('No administrator is available right now. Please try again shortly.');
  }
  const amountText =
    amountUgx && amountUgx > 0 ? ` (UGX ${Math.round(amountUgx).toLocaleString('en-UG')})` : '';
  await notifyMany(
    adminSnap.docs.map((d) => d.id),
    () => ({
      title: 'Private MTN Details Requested',
      message: `${userProfile.username} (${userProfile.email}) requested private MTN MoMo details for ${purpose}${amountText}. Use Admin Console → Send Reply to message them privately.`,
      link: `/admin`,
      type: 'info',
    })
  );
}

export async function sendPrivateAdminReply({
  targetUserId,
  title,
  message,
  link = '/notifications',
}: {
  targetUserId: string;
  title: string;
  message: string;
  link?: string;
}): Promise<void> {
  const cleanTitle = title.trim().slice(0, 120);
  const cleanMessage = message.trim().slice(0, 500);
  if (!targetUserId || !cleanTitle || !cleanMessage) {
    throw new Error('Recipient, title, and private message are required.');
  }
  await createNotification({
    userId: targetUserId,
    title: cleanTitle,
    message: cleanMessage,
    link,
    type: 'info',
  });
}

// -------------------- PRIZE ESCROW DEPOSITS & PAYOUTS --------------------
export async function submitPrizeDeposit({
  tournament,
  organizerProfile,
  senderPhone,
  transactionId,
  note = '',
}: {
  tournament: Tournament;
  organizerProfile: UserProfile;
  senderPhone: string;
  transactionId: string;
  note?: string;
}): Promise<string> {
  if (tournament.creatorId !== organizerProfile.uid && organizerProfile.email?.toLowerCase() !== 'projectict81@gmail.com') {
    throw new Error('Only the tournament organizer can submit the prize deposit.');
  }
  const amountUgx = Math.round(Number(tournament.prizePoolUgx) || 0);
  if (amountUgx < MIN_PRIZE_POOL_UGX || amountUgx > MAX_PRIZE_POOL_UGX) {
    throw new Error('This tournament does not have a valid prize pool amount configured.');
  }
  if (tournament.prizeStatus === 'funded_locked' || tournament.prizeStatus === 'paid_out') {
    throw new Error('This prize pool is already verified and locked.');
  }

  const cleanPhone = normalizePhone(senderPhone);
  const cleanTxId = normalizeTransactionId(transactionId);
  if (!isValidMtnPhone(cleanPhone)) {
    throw new Error('Enter a valid MTN Uganda phone number (e.g. 07XXXXXXXX or +2567XXXXXXXX).');
  }
  if (!isValidTransactionId(cleanTxId)) {
    throw new Error('Enter a valid MTN Mobile Money Transaction ID from your SMS receipt.');
  }

  await reservePaymentReference({
    transactionId: cleanTxId,
    kind: 'prize_deposit',
    amountUgx,
    idempotencyKey: `dep_${tournament.id}_${cleanTxId}`,
  });

  const depositRef = doc(collection(db, 'prizeDeposits'));
  const batch = writeBatch(db);
  batch.set(depositRef, {
    tournamentId: tournament.id,
    tournamentName: tournament.name.slice(0, 100),
    organizerId: organizerProfile.uid,
    organizerName: (organizerProfile.username || 'Organizer').slice(0, 40),
    amountUgx,
    prizeSplit: tournament.prizeSplit === 'top_three' ? 'top_three' : 'winner_only',
    mtnReceiver: MTN_PAYMENT_CHANNEL_ID,
    senderPhone: cleanPhone,
    transactionId: cleanTxId,
    note: note.trim().slice(0, 200),
    status: 'pending',
    adminNote: '',
    reviewedBy: null,
    reviewedAt: null,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.update(doc(db, 'tournaments', tournament.id), {
    prizeStatus: 'pending_verification',
    prizeDepositTxId: cleanTxId,
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'prizeDeposits');
  }

  await createNotification({
    userId: organizerProfile.uid,
    title: 'Prize Deposit Submitted',
    message: `Your UGX ${amountUgx.toLocaleString('en-UG')} prize escrow deposit for ${tournament.name} (Tx: ${cleanTxId}) is awaiting admin verification.`,
    link: `/tournaments/${tournament.id}`,
    type: 'info',
  });

  try {
    const adminSnap = await getDocs(
      query(collection(db, 'users'), where('role', '==', 'admin'), limit(10))
    );
    if (!adminSnap.empty) {
      await notifyMany(
        adminSnap.docs.map((d) => d.id),
        () => ({
          title: 'New Tournament Prize Deposit',
          message: `${organizerProfile.username} submitted UGX ${amountUgx.toLocaleString('en-UG')} prize escrow for ${tournament.name} (Tx: ${cleanTxId}).`,
          link: '/admin',
          type: 'warning',
        })
      );
    }
  } catch {
    // Non-fatal
  }

  return depositRef.id;
}

export async function reviewPrizeDeposit({
  deposit,
  reviewerProfile,
  decision,
  adminNote = '',
}: {
  deposit: PrizeDeposit;
  reviewerProfile: UserProfile;
  decision: 'approved' | 'rejected';
  adminNote?: string;
}): Promise<void> {
  if (deposit.status !== 'pending') {
    throw new Error('This prize deposit has already been reviewed.');
  }

  const batch = writeBatch(db);
  batch.update(doc(db, 'prizeDeposits', deposit.id), {
    status: decision,
    adminNote: adminNote.trim().slice(0, 300),
    reviewedBy: reviewerProfile.uid,
    reviewedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.update(doc(db, 'tournaments', deposit.tournamentId), {
    prizeStatus: decision === 'approved' ? 'funded_locked' : 'awaiting_deposit',
    prizeDepositTxId: decision === 'approved' ? deposit.transactionId : '',
    ...(decision === 'approved' ? { prizeLockedAt: serverTimestamp() } : {}),
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `prizeDeposits/${deposit.id}`);
  }

  if (decision === 'rejected') {
    await releaseRejectedTxReference(deposit.transactionId);
  }

  await createNotification({
    userId: deposit.organizerId,
    title:
      decision === 'approved' ? 'Prize Pool Verified & Locked' : 'Prize Deposit Rejected',
    message:
      decision === 'approved'
        ? `UGX ${deposit.amountUgx.toLocaleString('en-UG')} for ${deposit.tournamentName} is now verified and locked in escrow for the winner(s).`
        : `Your prize deposit for ${deposit.tournamentName} (Tx: ${deposit.transactionId}) was rejected${adminNote.trim() ? `: ${adminNote.trim()}` : '.'}`,
    link: `/tournaments/${deposit.tournamentId}`,
    type: decision === 'approved' ? 'success' : 'warning',
  });
}

export async function claimPrizePayout({
  payout,
  winnerProfile,
  payoutPhone,
  payoutName,
}: {
  payout: PrizePayout;
  winnerProfile: UserProfile;
  payoutPhone: string;
  payoutName: string;
}): Promise<void> {
  if (payout.winnerId !== winnerProfile.uid) {
    throw new Error('Only the verified prize winner can submit payout details.');
  }
  if (payout.status === 'paid') {
    throw new Error('This prize payout has already been completed.');
  }
  const cleanPhone = normalizePhone(payoutPhone);
  if (!isValidMtnPhone(cleanPhone)) {
    throw new Error('Enter a valid MTN Uganda phone number (e.g. 07XXXXXXXX or +2567XXXXXXXX).');
  }
  const cleanName = payoutName.trim().slice(0, 80);
  if (!cleanName) {
    throw new Error('Enter the registered MTN MoMo name matching your number.');
  }

  try {
    await updateDoc(doc(db, 'prizePayouts', payout.id), {
      payoutPhone: cleanPhone,
      payoutName: cleanName,
      status: 'ready_for_payout',
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `prizePayouts/${payout.id}`);
  }

  try {
    const adminSnap = await getDocs(
      query(collection(db, 'users'), where('role', '==', 'admin'), limit(10))
    );
    if (!adminSnap.empty) {
      await notifyMany(
        adminSnap.docs.map((d) => d.id),
        () => ({
          title: 'Prize Payout Claimed',
          message: `${winnerProfile.username} submitted private MTN payout details to receive UGX ${payout.amountUgx.toLocaleString('en-UG')} (#${payout.rank} in ${payout.tournamentName}).`,
          link: '/admin',
          type: 'warning',
        })
      );
    }
  } catch {
    // Non-fatal
  }
}

export async function completePrizePayout({
  payout,
  reviewerProfile,
  payoutTxId,
  adminNote = '',
}: {
  payout: PrizePayout;
  reviewerProfile: UserProfile;
  payoutTxId: string;
  adminNote?: string;
}): Promise<void> {
  if (payout.status === 'paid') {
    throw new Error('This payout is already marked as paid.');
  }
  const cleanTxId = normalizeTransactionId(payoutTxId);
  if (!isValidTransactionId(cleanTxId)) {
    throw new Error('Enter the official MTN MoMo payout Transaction ID as proof.');
  }

  try {
    await updateDoc(doc(db, 'prizePayouts', payout.id), {
      payoutTxId: cleanTxId,
      status: 'paid',
      adminNote: adminNote.trim().slice(0, 300),
      paidBy: reviewerProfile.uid,
      paidAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    // If all payouts for this tournament are now paid, flip tournament status to paid_out
    const allPayoutsSnap = await getDocs(
      query(
        collection(db, 'prizePayouts'),
        where('tournamentId', '==', payout.tournamentId),
        limit(10)
      )
    );
    const docs = allPayoutsSnap.docs.map((d) => d.data() as PrizePayout);
    const allPaid = docs.length > 0 && docs.every((p) => p.status === 'paid');
    if (allPaid) {
      await updateDoc(doc(db, 'tournaments', payout.tournamentId), {
        prizeStatus: 'paid_out',
        prizePaidOutAt: serverTimestamp(),
        prizePayoutProofCount: docs.length,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `prizePayouts/${payout.id}`);
  }

  await createNotification({
    userId: payout.winnerId,
    title: 'Tournament Prize Sent!',
    message: `Your #${payout.rank} prize of UGX ${payout.amountUgx.toLocaleString('en-UG')} for ${payout.tournamentName} has been sent via MTN MoMo (Receipt Tx: ${cleanTxId}).`,
    link: `/tournaments/${payout.tournamentId}`,
    type: 'success',
  });
}

// -------------------- CREATOR DONATIONS / TIPS --------------------
export async function submitCreatorDonation({
  userProfile,
  amountUgx,
  senderPhone,
  transactionId,
  message = '',
}: {
  userProfile: UserProfile;
  amountUgx: number;
  senderPhone: string;
  transactionId: string;
  message?: string;
}): Promise<string> {
  const cleanAmount = Math.round(Number(amountUgx) || 0);
  if (cleanAmount < MIN_DONATION_UGX || cleanAmount > MAX_DONATION_UGX) {
    throw new Error(
      `Tip amount must be between UGX ${MIN_DONATION_UGX.toLocaleString('en-UG')} and UGX ${MAX_DONATION_UGX.toLocaleString('en-UG')}.`
    );
  }
  const cleanPhone = normalizePhone(senderPhone);
  const cleanTxId = normalizeTransactionId(transactionId);
  if (!isValidMtnPhone(cleanPhone)) {
    throw new Error('Enter a valid MTN Uganda phone number (e.g. 07XXXXXXXX or +2567XXXXXXXX).');
  }
  if (!isValidTransactionId(cleanTxId)) {
    throw new Error('Enter a valid MTN Mobile Money Transaction ID from your SMS receipt.');
  }

  await reservePaymentReference({
    transactionId: cleanTxId,
    kind: 'donation',
    amountUgx: cleanAmount,
    idempotencyKey: `don_${userProfile.uid}_${cleanTxId}`,
  });

  const donationRef = doc(collection(db, 'donations'));
  try {
    await setDoc(donationRef, {
      userId: userProfile.uid,
      username: (userProfile.username || 'Supporter').slice(0, 40),
      userEmail: (userProfile.email || '').slice(0, 120),
      amountUgx: cleanAmount,
      mtnReceiver: MTN_PAYMENT_CHANNEL_ID,
      senderPhone: cleanPhone,
      transactionId: cleanTxId,
      message: message.trim().slice(0, 300),
      status: 'pending',
      adminNote: '',
      reviewedBy: null,
      reviewedAt: null,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'donations');
  }

  await createNotification({
    userId: userProfile.uid,
    title: 'Tip Submitted — Thank You!',
    message: `Your UGX ${cleanAmount.toLocaleString('en-UG')} tip to the DLS ARENA creator (Tx: ${cleanTxId}) is awaiting verification.`,
    link: '/about',
    type: 'success',
  });

  try {
    const adminSnap = await getDocs(
      query(collection(db, 'users'), where('role', '==', 'admin'), limit(10))
    );
    if (!adminSnap.empty) {
      await notifyMany(
        adminSnap.docs.map((d) => d.id),
        () => ({
          title: 'New Creator Tip Received',
          message: `${userProfile.username} sent a tip of UGX ${cleanAmount.toLocaleString('en-UG')} (Tx: ${cleanTxId}).`,
          link: '/admin',
          type: 'success',
        })
      );
    }
  } catch {
    // Non-fatal
  }

  return donationRef.id;
}

export async function reviewCreatorDonation({
  donation,
  reviewerProfile,
  decision,
  adminNote = '',
}: {
  donation: CreatorDonation;
  reviewerProfile: UserProfile;
  decision: 'approved' | 'rejected';
  adminNote?: string;
}): Promise<void> {
  if (donation.status !== 'pending') {
    throw new Error('This tip has already been reviewed.');
  }

  try {
    await updateDoc(doc(db, 'donations', donation.id), {
      status: decision,
      adminNote: adminNote.trim().slice(0, 300),
      reviewedBy: reviewerProfile.uid,
      reviewedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `donations/${donation.id}`);
  }

  await createNotification({
    userId: donation.userId,
    title: decision === 'approved' ? 'Tip Verified — Thank You!' : 'Tip Could Not Be Verified',
    message:
      decision === 'approved'
        ? `Thank you for supporting DLS ARENA! Your tip of UGX ${donation.amountUgx.toLocaleString('en-UG')} (Tx: ${donation.transactionId}) has been confirmed.`
        : `Your tip submission (Tx: ${donation.transactionId}) could not be confirmed${adminNote.trim() ? `: ${adminNote.trim()}` : '.'}`,
    link: '/about',
    type: decision === 'approved' ? 'success' : 'warning',
  });
}

// -------------------- PLATFORM CREATOR CONFIG --------------------
export const DEFAULT_PLATFORM_CONFIG: PlatformConfig = {
  creatorName: 'DLS ARENA Creator',
  creatorTitle: 'Founder & Lead Developer',
  creatorBio:
    'Built to give Dream League Soccer players across Uganda and around the world a fair, organized home for knockout cups, round-robin leagues, verified match scores, and transparent prize competitions.',
  location: 'Uganda',
};

export async function getPlatformConfig(): Promise<PlatformConfig> {
  try {
    const snap = await getDoc(doc(db, 'platformConfig', 'public'));
    if (!snap.exists()) return DEFAULT_PLATFORM_CONFIG;
    const data = snap.data() as Partial<PlatformConfig>;
    return {
      creatorName: data.creatorName?.trim() || DEFAULT_PLATFORM_CONFIG.creatorName,
      creatorTitle: data.creatorTitle?.trim() || DEFAULT_PLATFORM_CONFIG.creatorTitle,
      creatorBio: data.creatorBio?.trim() || DEFAULT_PLATFORM_CONFIG.creatorBio,
      location: data.location?.trim() || DEFAULT_PLATFORM_CONFIG.location,
      updatedAt: data.updatedAt,
    };
  } catch {
    return DEFAULT_PLATFORM_CONFIG;
  }
}

export async function updatePlatformConfig(
  updates: Omit<PlatformConfig, 'updatedAt'>
): Promise<void> {
  const cleanName = updates.creatorName.trim().slice(0, 80);
  if (!cleanName) {
    throw new Error('Creator name cannot be empty.');
  }
  try {
    await setDoc(doc(db, 'platformConfig', 'public'), {
      creatorName: cleanName,
      creatorTitle: updates.creatorTitle.trim().slice(0, 100),
      creatorBio: updates.creatorBio.trim().slice(0, 800),
      location: updates.location.trim().slice(0, 80),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'platformConfig/public');
  }
}

// -------------------- LIVE MATCH CHAT --------------------
export async function sendMatchMessage({
  matchId,
  tournamentId,
  participants,
  sender,
  text,
}: {
  matchId: string;
  tournamentId: string;
  participants: string[];
  sender: { uid: string; username: string };
  text: string;
}): Promise<string> {
  const cleanText = text.trim().slice(0, 300);
  if (!cleanText) {
    throw new Error('Message cannot be empty.');
  }
  const uniqueParticipants = Array.from(new Set(participants.filter(Boolean)));
  const msgRef = doc(collection(db, 'matchMessages'));
  try {
    await setDoc(msgRef, {
      matchId,
      tournamentId,
      senderId: sender.uid,
      senderName: (sender.username || 'Player').slice(0, 40),
      participants: uniqueParticipants,
      text: cleanText,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'matchMessages');
  }
  return msgRef.id;
}

