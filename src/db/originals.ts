import type { Original } from '../models/work'
import { db } from './database'

// Call inside a write transaction including originals, papers, inbox and mistakes.
export async function releaseOriginal(id: string) {
  if (await db.papers.where('originalIds').equals(id).count()) return
  if (await db.inbox.get(id) || await db.inbox.where('pdf.id').equals(id).count()) return
  if (await db.inbox.filter(row => row.drafts.some(d => !!d.local?.related.includes(id))).first()) return
  if (await db.mistakes.filter(row => row.originalId === id || !!row.extraOriginalIds?.includes(id)).first()) return
  await db.originals.delete(id)
}

// WebKit private storage may reject Blob/File writes. Old databases still hold Blobs.
export function imageBlob(source: Original): Blob {
  return source.image instanceof Blob ? source.image : new Blob([source.image], { type: source.mime })
}
