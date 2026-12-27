import { useEffect, useMemo, useState } from 'react'
import { supabase, supabaseConfigMissing } from './supabaseClient'
import './App.css'

const CATEGORIES = ['Everything', 'Books', 'Electronics', 'Lab gear', 'Cycles', 'Hostel']
const MAX_PHOTO_SIZE = 3 * 1024 * 1024
const REQUIRE_MSRIT_EMAIL = import.meta.env.VITE_REQUIRE_MSRIT_EMAIL === 'true'

function money(value) {
  return value === 0 ? 'Free' : `₹${Number(value).toLocaleString('en-IN')}`
}

function App() {
  const [session, setSession] = useState(null)
  const [checkingSession, setCheckingSession] = useState(true)
  const [authMode, setAuthMode] = useState('login')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [authMessage, setAuthMessage] = useState('')
  const [authBusy, setAuthBusy] = useState(false)
  const [listings, setListings] = useState([])
  const [listingsBusy, setListingsBusy] = useState(false)
  const [pageMessage, setPageMessage] = useState('')
  const [category, setCategory] = useState('Everything')
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState('new')
  const [mine, setMine] = useState(false)
  const [showForm, setShowForm] = useState(false)
  const [savingListing, setSavingListing] = useState(false)
  const [itemTitle, setItemTitle] = useState('')
  const [itemPrice, setItemPrice] = useState('')
  const [itemCategory, setItemCategory] = useState('Books')
  const [itemDescription, setItemDescription] = useState('')
  const [photos, setPhotos] = useState([])

  useEffect(() => {
    if (supabaseConfigMissing) {
      setCheckingSession(false)
      return undefined
    }

    let alive = true
    supabase.auth.getSession().then(({ data, error }) => {
      if (!alive) return
      if (error) setAuthMessage(error.message)
      setSession(data?.session ?? null)
      setCheckingSession(false)
    })

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (alive) setSession(nextSession)
    })

    return () => {
      alive = false
      subscription.unsubscribe()
    }
  }, [])

  useEffect(() => {
    if (!session) {
      setListings([])
      return
    }

    let alive = true
    async function loadListings() {
      setListingsBusy(true)
      setPageMessage('')
      const { data, error } = await supabase
        .from('listings')
        .select('*, seller:marketplace_profiles!listings_seller_id_fkey(display_name), listing_images(id, storage_path, sort_order)')
        .order('created_at', { ascending: false })

      if (!alive) return
      if (error) {
        setPageMessage(error.message)
        setListings([])
        setListingsBusy(false)
        return
      }

      const withPhotos = await Promise.all((data ?? []).map(async (row) => {
        const orderedImages = [...(row.listing_images ?? [])].sort((a, b) => a.sort_order - b.sort_order)
        const signedImages = await Promise.all(orderedImages.map(async (image) => {
          const { data: signed, error: imageError } = await supabase.storage
            .from('listing-images')
            .createSignedUrl(image.storage_path, 60 * 60)
          return imageError ? null : { ...image, url: signed.signedUrl }
        }))
        return {
          ...row,
          images: signedImages.filter(Boolean),
          sellerName: row.seller?.display_name ?? 'MSRIT student',
          own: row.seller_id === session.user.id,
        }
      }))

      if (alive) {
        setListings(withPhotos)
        setListingsBusy(false)
      }
    }

    loadListings()
    return () => { alive = false }
  }, [session])

  const visibleListings = useMemo(() => {
    const words = query.trim().toLowerCase()
    const result = listings.filter((listing) => {
      const matchesCategory = category === 'Everything' || listing.category === category
      const matchesWords = !words || `${listing.title} ${listing.description} ${listing.category}`.toLowerCase().includes(words)
      return matchesCategory && matchesWords && (mine ? listing.own : listing.status === 'available')
    })
    if (sort === 'low') result.sort((a, b) => a.price - b.price)
    return result
  }, [listings, category, query, sort, mine])

  async function handleAuth(event) {
    event.preventDefault()
    setAuthBusy(true)
    setAuthMessage('')

    try {
      if (authMode === 'signup') {
        const cleanEmail = email.trim().toLowerCase()
        const emailPattern = /^1ms\d{2}[a-z]{2}\d{3}@msrit\.edu$/i
        if (REQUIRE_MSRIT_EMAIL && !emailPattern.test(cleanEmail)) {
          setAuthMessage('Use your MSRIT email in the format 1MS23CS001@msrit.edu.')
          return
        }
        const { data, error } = await supabase.auth.signUp({
          email: cleanEmail,
          password,
          options: {
            emailRedirectTo: window.location.origin,
            data: { display_name: name.trim() },
          },
        })
        if (error) throw error
        if (data.session) setSession(data.session)
        setAuthMessage(`Account created. Check ${cleanEmail} for the verification email.`)
      } else {
        const { data, error } = await supabase.auth.signInWithPassword({
          email: email.trim().toLowerCase(),
          password,
        })
        if (error) throw error
        setSession(data.session)
        setAuthMessage('')
      }
    } catch (error) {
      setAuthMessage(error.message || 'Could not connect to Supabase. Try again.')
    } finally {
      setAuthBusy(false)
    }
  }

  async function handleSignOut() {
    const { error } = await supabase.auth.signOut()
    if (error) setPageMessage(error.message)
  }

  function resetListingForm() {
    setItemTitle('')
    setItemPrice('')
    setItemCategory('Books')
    setItemDescription('')
    setPhotos([])
  }

  async function handleCreateListing(event) {
    event.preventDefault()
    setSavingListing(true)
    setPageMessage('')

    const selectedPhotos = Array.from(photos).slice(0, 3)
    const invalidPhoto = selectedPhotos.find((file) => (
      !['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > MAX_PHOTO_SIZE
    ))
    if (invalidPhoto) {
      setPageMessage('Use JPG, PNG, or WebP photos under 3 MB each.')
      setSavingListing(false)
      return
    }

    let listingId
    const uploadedPaths = []
    try {
      const { data: listing, error: listingError } = await supabase
        .from('listings')
        .insert({
          seller_id: session.user.id,
          title: itemTitle.trim(),
          price: Number(itemPrice),
          category: itemCategory,
          description: itemDescription.trim(),
        })
        .select('id')
        .single()
      if (listingError) throw listingError
      listingId = listing.id

      const imageRows = []
      for (const [index, file] of selectedPhotos.entries()) {
        const extension = file.type === 'image/jpeg' ? 'jpg' : file.type.split('/')[1]
        const path = `${session.user.id}/${listingId}/${crypto.randomUUID()}.${extension}`
        const { error: uploadError } = await supabase.storage
          .from('listing-images')
          .upload(path, file, { contentType: file.type, upsert: false })
        if (uploadError) throw uploadError
        uploadedPaths.push(path)
        imageRows.push({ listing_id: listingId, storage_path: path, sort_order: index })
      }

      if (imageRows.length) {
        const { error: imagesError } = await supabase.from('listing_images').insert(imageRows)
        if (imagesError) throw imagesError
      }

      setShowForm(false)
      resetListingForm()
      const { data, error } = await supabase
        .from('listings')
        .select('*, seller:marketplace_profiles!listings_seller_id_fkey(display_name), listing_images(id, storage_path, sort_order)')
        .order('created_at', { ascending: false })
      if (error) throw error
      const refreshed = await Promise.all((data ?? []).map(async (row) => {
        const images = await Promise.all((row.listing_images ?? []).map(async (image) => {
          const { data: signed } = await supabase.storage.from('listing-images').createSignedUrl(image.storage_path, 60 * 60)
          return signed ? { ...image, url: signed.signedUrl } : null
        }))
        return { ...row, images: images.filter(Boolean), sellerName: row.seller?.display_name ?? 'MSRIT student', own: row.seller_id === session.user.id }
      }))
      setListings(refreshed)
    } catch (error) {
      if (uploadedPaths.length) await supabase.storage.from('listing-images').remove(uploadedPaths)
      if (listingId) await supabase.from('listings').delete().eq('id', listingId)
      setPageMessage(error.message || 'Could not save this listing.')
    } finally {
      setSavingListing(false)
    }
  }

  async function changeListing(listing, update) {
    setPageMessage('')
    const { error } = await supabase.from('listings').update(update).eq('id', listing.id)
    if (error) {
      setPageMessage(error.message)
      return
    }
    if (update.status === 'sold') {
      setListings((current) => current.map((item) => item.id === listing.id ? { ...item, status: 'sold' } : item))
    } else {
      setListings((current) => current.filter((item) => item.id !== listing.id))
    }
  }

  async function deleteListing(listing) {
    setPageMessage('')
    const paths = listing.images.map((image) => image.storage_path)
    if (paths.length) {
      const { error } = await supabase.storage.from('listing-images').remove(paths)
      if (error) {
        setPageMessage(error.message)
        return
      }
    }
    const { error } = await supabase.from('listings').delete().eq('id', listing.id)
    if (error) {
      setPageMessage(error.message)
      return
    }
    setListings((current) => current.filter((item) => item.id !== listing.id))
  }

  if (supabaseConfigMissing) {
    return (
      <main className="setup-screen">
        <section className="setup-card">
          <p className="eyebrow">RITrade setup</p>
          <h1>Connect Supabase</h1>
          <p>Add <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_PUBLISHABLE_KEY</code> to <code>web/.env</code>, then restart Vite.</p>
        </section>
      </main>
    )
  }

  if (checkingSession) return <main className="setup-screen"><p>Connecting to RITrade…</p></main>

  if (!session) {
    return (
      <main className="auth-screen">
        <section className="auth-card">
          <a className="brand" href="/">RI<span>TRADE</span></a>
          <p className="eyebrow">MSRIT student marketplace</p>
          <h1>{authMode === 'signup' ? 'Create your account' : 'Welcome back'}</h1>
          <p className="auth-copy">{authMode === 'signup' && !REQUIRE_MSRIT_EMAIL ? 'Testing mode: use an email you can access. Campus-only verification can be enabled before launch.' : 'Use your college email to browse and trade with students on campus.'}</p>
          <form className="auth-form" onSubmit={handleAuth}>
            {authMode === 'signup' && (
              <label>Name<input value={name} onChange={(event) => setName(event.target.value)} maxLength={60} required /></label>
            )}
            <label>{REQUIRE_MSRIT_EMAIL ? 'MSRIT college email' : 'Email address'}<input type="email" value={email} onChange={(event) => setEmail(event.target.value)} required /></label>
            <label>Password<input type="password" value={password} onChange={(event) => setPassword(event.target.value)} minLength={8} required /></label>
            {authMessage && <p className="notice" role="status">{authMessage}</p>}
            <button className="button button-dark auth-submit" disabled={authBusy}>
              {authBusy ? 'Please wait…' : authMode === 'signup' ? 'Create account' : 'Log in'}
            </button>
          </form>
          <p className="auth-switch">
            {authMode === 'signup' ? 'Already registered?' : 'New to RITrade?'}{' '}
            <button type="button" onClick={() => { setAuthMode(authMode === 'signup' ? 'login' : 'signup'); setAuthMessage('') }}>
              {authMode === 'signup' ? 'Log in' : 'Create account'}
            </button>
          </p>
        </section>
      </main>
    )
  }

  return (
    <div className="market-app">
      <header className="topbar">
        <a className="brand" href="/">RI<span>TRADE</span></a>
        <input className="search" aria-label="Search listings" placeholder="Search a book, a drafter, a cycle…" value={query} onChange={(event) => setQuery(event.target.value)} />
        <button className="button button-yellow" onClick={() => setShowForm((open) => !open)}>{showForm ? 'Close' : 'Sell an item'}</button>
        <button className="button button-plain" onClick={handleSignOut}>Log out</button>
      </header>

      <section className="hero">
        <div>
          <p className="eyebrow">The marketplace for MSRIT</p>
          <h1>Buy it from someone who used it once.</h1>
          <p>Books, lab gear, cycles and more. Meet on campus, check the item, then pay.</p>
        </div>
        <aside className="hero-note"><strong>Make room for the next semester.</strong><span>List what you don’t need. Find what you do.</span></aside>
      </section>

      <nav className="categories" aria-label="Categories">
        {CATEGORIES.map((item) => (
          <button key={item} className={category === item ? 'selected' : ''} onClick={() => setCategory(item)}>{item}</button>
        ))}
      </nav>

      <main className="market-main">
        {showForm && (
          <form className="listing-form" onSubmit={handleCreateListing}>
            <div className="form-heading"><div><p className="eyebrow">Your listing</p><h2>Sell an item</h2></div><button type="button" className="button button-plain" onClick={() => setShowForm(false)}>Close</button></div>
            <div className="form-grid">
              <label>Item name<input value={itemTitle} onChange={(event) => setItemTitle(event.target.value)} maxLength={60} required /></label>
              <label>Price in ₹<input type="number" min="0" max="200000" step="1" value={itemPrice} onChange={(event) => setItemPrice(event.target.value)} required /></label>
              <label>Category<select value={itemCategory} onChange={(event) => setItemCategory(event.target.value)}>{CATEGORIES.slice(1).map((item) => <option key={item}>{item}</option>)}</select></label>
              <label className="wide-field">Condition and details<textarea value={itemDescription} onChange={(event) => setItemDescription(event.target.value)} maxLength={400} required /></label>
              <label className="wide-field">Photos (up to 3, 3 MB each)<input type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={(event) => setPhotos(Array.from(event.target.files ?? []).slice(0, 3))} /></label>
            </div>
            <button className="button button-dark" disabled={savingListing}>{savingListing ? 'Saving…' : 'Post listing'}</button>
          </form>
        )}

        <div className="section-heading"><h2>{mine ? 'My listings' : 'Fresh on campus'}</h2><div className="section-tools"><button className={`button ${mine ? 'button-dark' : 'button-plain'}`} aria-pressed={mine} onClick={() => setMine((value) => !value)}>{mine ? 'Browse all' : 'My listings'}</button><label className="sort-label">Sort<select value={sort} onChange={(event) => setSort(event.target.value)}><option value="new">Newest</option><option value="low">Lowest price</option></select></label></div></div>
        {pageMessage && <p className="notice" role="status">{pageMessage}</p>}
        {listingsBusy ? <p className="empty-state">Loading listings…</p> : visibleListings.length === 0 ? <p className="empty-state">Nothing here yet. Try another search or list something.</p> : (
          <div className="listing-grid">
            {visibleListings.map((listing) => (
              <article className="listing-card" key={listing.id}>
                <div className="listing-photo">
                  {listing.images[0]?.url ? <img src={listing.images[0].url} alt={listing.title} /> : <span aria-hidden="true">{listing.category}</span>}
                </div>
                <p className="listing-price">{money(listing.price)}</p>
                <h3>{listing.title}</h3>
                <p className="listing-meta">{listing.category} · {listing.sellerName}</p>
                <p className="listing-description">{listing.description}</p>
                <p className="meetup-note">Arrange a campus meetup to check the item.</p>
                {listing.own && <div className="listing-actions"><button onClick={() => changeListing(listing, { status: listing.status === 'sold' ? 'available' : 'sold' })}>{listing.status === 'sold' ? 'Mark available' : 'Mark sold'}</button><button onClick={() => deleteListing(listing)}>Delete</button></div>}
              </article>
            ))}
          </div>
        )}
      </main>
    </div>
  )
}

export default App
