// Installed PWA share target. Intercept only this local endpoint, never forward the file.
self.addEventListener('fetch', event => {
  const endpoint = new URL('receive', self.registration.scope)
  if (event.request.method !== 'POST' || event.request.url !== endpoint.href) return
  event.respondWith((async () => {
    const next = new URL('inbox', self.registration.scope)
    try {
      const data = await event.request.formData()
      const images = data.getAll('images').filter(f => f instanceof File && f.type.startsWith('image/'))
      if (!images.length) throw new Error('empty')
      const files = new FormData()
      for (const file of images) files.append('images', file)
      const id = crypto.randomUUID()
      const store = await caches.open('weakdetect-share-v1')
      await store.put(new URL('handoff/' + id, self.registration.scope), new Response(files))
      next.searchParams.set('shared', id)
    } catch {
      next.searchParams.set('shared', 'error')
    }
    return Response.redirect(next.href, 303)
  })())
})
