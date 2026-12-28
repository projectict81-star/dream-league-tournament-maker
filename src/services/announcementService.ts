import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import type {
  Announcement,
  AnnouncementCategory,
  NotificationPrefs,
  TournamentParticipant,
} from '../types';
import {
  detectAttachmentType,
  isValidHttpsUrl,
} from '../utils/announcements';

export interface AnnouncementInput {
  tournamentId: string;
  tournamentName: string;
  organizerId: string;
  organizerName: string;
  title: string;
  message: string;
  category: AnnouncementCategory;
  attachmentUrl: string;
  attachmentName: string;
  visibility: 'public' | 'tournament';
  isPinned: boolean;
  isPublished: boolean;
  isArchived?: boolean;
  scheduledAt: string;
  expiresAt: string;
}

async function fetchTournamentAudienceIds(
  tournamentId: string,
  organizerId: string
): Promise<string[]> {
  if (!tournamentId || tournamentId === 'global') return [];
  try {
    const snap = await getDocs(
      query(
        collection(db, 'tournamentParticipants'),
        where('tournamentId', '==', tournamentId),
        where('status', '==', 'approved'),
        limit(95)
      )
    );
    const ids = new Set<string>();
    if (organizerId) ids.add(organizerId);
    snap.docs.forEach((d) => {
      const data = d.data() as Partial<TournamentParticipant>;
      if (data.userId) ids.add(data.userId);
    });
    return Array.from(ids).slice(0, 100);
  } catch {
    return organizerId ? [organizerId] : [];
  }
}

async function sendAnnouncementNotifications({
  audienceIds,
  organizerId,
  title,
  tournamentName,
  category,
}: {
  audienceIds: string[];
  organizerId: string;
  title: string;
  tournamentName: string;
  category: AnnouncementCategory;
}): Promise<void> {
  const recipients = audienceIds.filter((uid) => uid && uid !== organizerId).slice(0, 45);
  if (recipients.length === 0) return;

  try {
    const batch = writeBatch(db);
    recipients.forEach((uid) => {
      const nRef = doc(collection(db, 'notifications'));
      batch.set(nRef, {
        userId: uid,
        title: `${category}: ${title}`.slice(0, 120),
        message: `New announcement for ${tournamentName}. Tap to open the Announcements Centre.`.slice(
          0,
          500
        ),
        link: '/announcements',
        type: category === 'Emergency Notices' ? 'warning' : 'tournament',
        read: false,
        createdAt: serverTimestamp(),
      });
    });
    await batch.commit();
  } catch (err) {
    // Non-fatal: announcement itself is already saved
    console.warn('Could not fan out announcement notifications:', err);
  }
}

export async function createAnnouncement(input: AnnouncementInput): Promise<string> {
  const cleanTitle = input.title.trim().slice(0, 140);
  const cleanMessage = input.message.trim().slice(0, 4000);
  const cleanUrl = input.attachmentUrl.trim().slice(0, 500);
  if (!cleanTitle) throw new Error('Announcement title is required.');
  if (!cleanMessage) throw new Error('Announcement message is required.');
  if (cleanUrl && !isValidHttpsUrl(cleanUrl)) {
    throw new Error('Attachment link must be a valid https:// URL.');
  }

  const isPublic = input.visibility === 'public';
  const audienceIds = isPublic
    ? []
    : await fetchTournamentAudienceIds(input.tournamentId, input.organizerId);

  const scheduledFuture =
    Boolean(input.scheduledAt) && Date.parse(input.scheduledAt) > Date.now();

  const ref = doc(collection(db, 'announcements'));
  try {
    await setDoc(ref, {
      tournamentId: input.tournamentId || 'global',
      tournamentName: (input.tournamentName || 'Platform Announcement').slice(0, 100),
      organizerId: input.organizerId,
      organizerName: (input.organizerName || 'Organizer').slice(0, 40),
      title: cleanTitle,
      message: cleanMessage,
      category: input.category,
      attachmentUrl: cleanUrl,
      attachmentName: (input.attachmentName || '').trim().slice(0, 120),
      attachmentType: cleanUrl ? detectAttachmentType(cleanUrl) : '',
      visibility: input.visibility,
      audienceIds,
      isPinned: Boolean(input.isPinned),
      isPublished: Boolean(input.isPublished),
      isArchived: Boolean(input.isArchived),
      scheduledAt: input.scheduledAt || '',
      expiresAt: input.expiresAt || '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'announcements');
  }

  if (input.isPublished && !scheduledFuture && !isPublic) {
    await sendAnnouncementNotifications({
      audienceIds,
      organizerId: input.organizerId,
      title: cleanTitle,
      tournamentName: input.tournamentName,
      category: input.category,
    });
  }

  return ref.id;
}

export async function updateAnnouncement(
  existing: Announcement,
  updates: Partial<AnnouncementInput>
): Promise<void> {
  const cleanUrl =
    updates.attachmentUrl !== undefined
      ? updates.attachmentUrl.trim().slice(0, 500)
      : existing.attachmentUrl;
  if (cleanUrl && !isValidHttpsUrl(cleanUrl)) {
    throw new Error('Attachment link must be a valid https:// URL.');
  }

  const nextVisibility = updates.visibility || existing.visibility;
  const audienceIds =
    nextVisibility === 'public'
      ? []
      : await fetchTournamentAudienceIds(existing.tournamentId, existing.organizerId);

  const payload: Record<string, unknown> = {
    title: (updates.title ?? existing.title).trim().slice(0, 140),
    message: (updates.message ?? existing.message).trim().slice(0, 4000),
    category: updates.category ?? existing.category,
    attachmentUrl: cleanUrl,
    attachmentName: (updates.attachmentName ?? existing.attachmentName).trim().slice(0, 120),
    attachmentType: cleanUrl ? detectAttachmentType(cleanUrl) : '',
    visibility: nextVisibility,
    audienceIds,
    isPinned: updates.isPinned ?? existing.isPinned,
    isPublished: updates.isPublished ?? existing.isPublished,
    isArchived: updates.isArchived ?? existing.isArchived,
    scheduledAt: updates.scheduledAt ?? existing.scheduledAt,
    expiresAt: updates.expiresAt ?? existing.expiresAt,
    updatedAt: serverTimestamp(),
  };

  try {
    await updateDoc(doc(db, 'announcements', existing.id), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `announcements/${existing.id}`);
  }

  const becamePublished = !existing.isPublished && payload.isPublished === true;
  const scheduledStr = String(payload.scheduledAt || '');
  const scheduledFuture = Boolean(scheduledStr) && Date.parse(scheduledStr) > Date.now();
  if (becamePublished && !scheduledFuture && nextVisibility === 'tournament') {
    await sendAnnouncementNotifications({
      audienceIds,
      organizerId: existing.organizerId,
      title: String(payload.title),
      tournamentName: existing.tournamentName,
      category: payload.category as AnnouncementCategory,
    });
  }
}

export async function syncAnnouncementAudience(announcement: Announcement): Promise<number> {
  if (announcement.visibility === 'public' || announcement.tournamentId === 'global') {
    return 0;
  }
  const audienceIds = await fetchTournamentAudienceIds(
    announcement.tournamentId,
    announcement.organizerId
  );
  try {
    await updateDoc(doc(db, 'announcements', announcement.id), {
      audienceIds,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `announcements/${announcement.id}`);
  }
  return audienceIds.length;
}

export async function deleteAnnouncement(announcementId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'announcements', announcementId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `announcements/${announcementId}`);
  }
}

export async function markAnnouncementRead(
  announcementId: string,
  userId: string
): Promise<void> {
  if (!announcementId || !userId) return;
  const readId = `${announcementId}_${userId}`;
  try {
    await setDoc(doc(db, 'announcementReads', readId), {
      announcementId,
      userId,
      readAt: serverTimestamp(),
    });
  } catch (err) {
    console.warn('Could not save announcement read state:', err);
  }
}

export async function getNotificationPrefs(userId: string): Promise<NotificationPrefs> {
  try {
    const snap = await getDoc(doc(db, 'notificationPrefs', userId));
    if (!snap.exists()) {
      return { emailAlerts: true, pushAlerts: false };
    }
    const data = snap.data() as Partial<NotificationPrefs>;
    return {
      emailAlerts: Boolean(data.emailAlerts),
      pushAlerts: Boolean(data.pushAlerts),
    };
  } catch {
    return { emailAlerts: true, pushAlerts: false };
  }
}

export async function saveNotificationPrefs(
  userId: string,
  prefs: { emailAlerts: boolean; pushAlerts: boolean }
): Promise<void> {
  try {
    await setDoc(doc(db, 'notificationPrefs', userId), {
      emailAlerts: Boolean(prefs.emailAlerts),
      pushAlerts: Boolean(prefs.pushAlerts),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `notificationPrefs/${userId}`);
  }
}
