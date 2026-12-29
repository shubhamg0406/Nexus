import { getFirebaseAdminFirestore } from './firebaseAdmin.js';
import type { PortfolioDocument, PortfolioMember } from './ai/types.js';

type PortfolioUser = { uid: string; email?: string };

function normalize(value?: string) {
  return (value || '').trim().toLowerCase();
}

function isSameEmail(left?: string, right?: string) {
  return Boolean(normalize(left)) && normalize(left) === normalize(right);
}

function memberMatchesUser(member: PortfolioMember, user: PortfolioUser) {
  return (Boolean(member.uid) && member.uid === user.uid) || isSameEmail(member.email, user.email);
}

function getMembers(doc: PortfolioDocument) {
  return Array.isArray(doc.members) ? doc.members : [];
}

function isNamedOwner(doc: PortfolioDocument, user: PortfolioUser) {
  return (Boolean(doc.ownerUid) && doc.ownerUid === user.uid) || isSameEmail(doc.ownerEmail, user.email);
}

export function isPortfolioMember(doc: PortfolioDocument, user: PortfolioUser) {
  const memberEmails = Array.isArray(doc.memberEmails) ? doc.memberEmails : [];
  return isNamedOwner(doc, user)
    || memberEmails.some((email) => isSameEmail(email, user.email))
    || getMembers(doc).some((member) => memberMatchesUser(member, user));
}

export function isPortfolioOwner(doc: PortfolioDocument, user: PortfolioUser) {
  return isNamedOwner(doc, user)
    || getMembers(doc).some((member) => member.role === 'owner' && memberMatchesUser(member, user));
}

/** Portfolios always live in Firestore, whichever database holds the server-side records. */
export async function getPortfolioById(portfolioId: string): Promise<PortfolioDocument | null> {
  // A slash would address a different document path.
  if (!portfolioId || portfolioId.includes('/')) return null;
  const snapshot = await getFirebaseAdminFirestore().collection('portfolios').doc(portfolioId).get();
  if (!snapshot.exists) return null;
  return { ...(snapshot.data() as Omit<PortfolioDocument, 'id'>), id: snapshot.id };
}

export async function getPersonalPortfolioByUid(uid: string) {
  return getPortfolioById(`user-${uid}`);
}
