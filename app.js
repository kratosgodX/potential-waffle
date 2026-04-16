// TutorFinder — app.js
// Firebase Firestore + All App Logic
// =============================================

// ------- FIREBASE CONFIG -------
// ⚠️ REPLACE with your own Firebase project config from:
// https://console.firebase.google.com → Project Settings → Your Apps → SDK setup
const firebaseConfig = {
  apiKey: "AIzaSyDmk4VxY4q8gNtLb7GKhhUC11a416nIs-U",
  authDomain: "tutor-finder-ce0b8.firebaseapp.com",
  projectId: "tutor-finder-ce0b8",
  storageBucket: "tutor-finder-ce0b8.firebasestorage.app",
  messagingSenderId: "485227451915",
  appId: "1:485227451915:web:ae52f4cde7e52b3116990e",
  measurementId: "G-1SD2V84GYT"
};

firebase.initializeApp(firebaseConfig);
const db = firebase.firestore();
const auth = firebase.auth();
const provider = new firebase.auth.GoogleAuthProvider();

// ------- AUTHENTICATION -------
async function loginUser() {
  try {
    const result = await auth.signInWithPopup(provider);
    const user = result.user;
    
    // Ensure user exists in 'users' collection
    const userRef = db.collection('users').doc(user.uid);
    const doc = await userRef.get();
    if (!doc.exists) {
      await userRef.set({
        uid: user.uid,
        name: user.displayName || 'Anonymous',
        email: user.email || '',
        points: 0,
        tutorsAdded: 0,
        createdAt: firebase.firestore.FieldValue.serverTimestamp()
      });
    }
    return user;
  } catch (error) {
    console.error("Login error:", error);
    throw error;
  }
}

// ------- GLOBAL STATE -------
let allTutors = [];
let currentSortKey = 'distance';
let userLat = null;
let userLng = null;

// ------- INIT -------
window.addEventListener('DOMContentLoaded', () => {
  if (document.getElementById('tutorGrid')) {
    getUserLocation().then(fetchTutors);
  }
});

// ------- GEOLOCATION: Get user's coordinates -------
function getUserLocation() {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve();
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        userLat = pos.coords.latitude;
        userLng = pos.coords.longitude;
        resolve();
      },
      () => resolve() // silently fail — distance will show as "N/A"
    );
  });
}

// ------- GEOCODE: Text address → lat/lng (via Open Nominatim) -------
async function geocodeAddress(address) {
  try {
    const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(address)}&format=json&limit=1`;
    const res = await fetch(url, {
      headers: { 'Accept-Language': 'en', 'User-Agent': 'TutorFinderApp/1.0' }
    });
    const data = await res.json();
    if (data && data.length > 0) {
      return { lat: parseFloat(data[0].lat), lng: parseFloat(data[0].lon) };
    }
  } catch (e) {
    console.warn('Geocoding failed:', e);
  }
  return null;
}

// ------- DISTANCE: Haversine Formula -------
function getDistanceKm(lat1, lng1, lat2, lng2) {
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}
function toRad(deg) { return deg * (Math.PI / 180); }

// ------- ADD TUTOR -------
async function addTutor(event) {
  event.preventDefault();

  let currentUser = auth.currentUser;
  if (!currentUser) {
    try {
      currentUser = await loginUser();
    } catch (e) {
      showError('You must log in to add a tutor.');
      return;
    }
  }

  const name = document.getElementById('tutorName').value.trim();
  const subject = document.getElementById('tutorSubject').value.trim();
  const fees = parseFloat(document.getElementById('tutorFees').value);
  const rating = parseFloat(document.getElementById('tutorRating').value);
  const phone = document.getElementById('tutorPhone').value.trim();
  const location = document.getElementById('tutorLocation').value.trim();
  const bio = document.getElementById('tutorBio')?.value.trim() || '';

  // Validation
  if (!name || !subject || isNaN(fees) || isNaN(rating) || !phone || !location) {
    showError('Please fill in all required fields.');
    return;
  }
  if (rating < 1 || rating > 5) {
    showError('Rating must be between 1 and 5.');
    return;
  }

  setSubmitLoading(true);
  hideError();

  // Geocode the location
  const coords = await geocodeAddress(location);

  const tutorData = {
    name,
    subject,
    fees,
    rating,
    phone,
    location,
    bio,
    lat: coords ? coords.lat : null,
    lng: coords ? coords.lng : null,
    approved: false,
    addedBy: currentUser.uid,
    whatsappClicks: 0,
    claimed: false,
    createdAt: firebase.firestore.FieldValue.serverTimestamp()
  };

  try {
    await db.collection('tutors').add(tutorData);
    setSubmitLoading(false);
    showSuccess();
  } catch (err) {
    setSubmitLoading(false);
    showError('Failed to save tutor. Please check your Firebase config and try again.');
    console.error('Firestore error:', err);
  }
}

// ------- FETCH TUTORS -------
async function fetchTutors() {
  showLoading(true);
  try {
    const snapshot = await db.collection('tutors')
      .where('approved', '==', true)
      .orderBy('createdAt', 'desc')
      .get();
    allTutors = snapshot.docs.map(doc => ({
      id: doc.id,
      ...doc.data()
    }))
      .filter(t => t.approved === true);
    // Attach distances
    allTutors = allTutors.map(t => ({
      ...t,
      distance: (userLat != null && userLng != null && t.lat != null && t.lng != null)
        ? getDistanceKm(
          Number(userLat),
          Number(userLng),
          Number(t.lat),
          Number(t.lng)
        )
        : null
    }));
    sortTutors(currentSortKey, null, false);
    renderTutors(allTutors);
  } catch (err) {
    showLoading(false);
    console.error('Fetch error:', err);
    document.getElementById('tutorGrid').innerHTML =
      `<div class="fetch-error"><p>⚠️ Could not load tutors. Check your Firebase connection.</p></div>`;
  }
  showLoading(false);
}

// ------- RENDER TUTOR CARDS -------
function renderTutors(tutors) {
  const grid = document.getElementById('tutorGrid');
  const empty = document.getElementById('emptyState');
  if (!grid) return;

  if (tutors.length === 0) {
    grid.innerHTML = '';
    empty.style.display = 'flex';
    return;
  }
  empty.style.display = 'none';

  grid.innerHTML = tutors.map((t, i) => {
    const dist = t.distance != null ? t.distance.toFixed(1) + ' km away' : 'Distance N/A';
    const stars = renderStars(t.rating);
    const isTopRated = t.rating >= 4.5;
    const whatsappLink = `https://wa.me/91${t.phone}?text=Hi%20${encodeURIComponent(t.name)},%20I%20found%20you%20on%20TutorFinder%20and%20I'm%20interested%20in%20${encodeURIComponent(t.subject)}%20tutoring.`;
    const initials = t.name.split(' ').map(n => n[0]).join('').toUpperCase().slice(0, 2);
    const avatarColor = getAvatarColor(t.name);
    const bio = t.bio ? `<p class="tutor-bio">${escapeHtml(t.bio)}</p>` : '';

    return `
      <div class="tutor-card" style="animation-delay:${i * 60}ms">
        ${isTopRated ? '<div class="top-badge">🏆 Top Rated</div>' : ''}
        <div class="card-header">
          <div class="tutor-avatar" style="background:${avatarColor}">${initials}</div>
          <div class="tutor-meta">
            <h3 class="tutor-name">${escapeHtml(t.name)}</h3>
            <span class="tutor-subject-tag">${escapeHtml(t.subject)}</span>
          </div>
        </div>
        <div class="card-stars">${stars}<span class="rating-num">${t.rating}</span></div>
        ${bio}
        <div class="card-details">
          <div class="detail-item">
            <span class="detail-icon">📍</span>
            <span>${escapeHtml(t.location)}</span>
          </div>
          <div class="detail-item">
            <span class="detail-icon">🛣️</span>
            <span class="dist-text">${dist}</span>
          </div>
        </div>
        <div class="card-footer">
          <div class="fee-block">
            <span class="fee-label">Per month</span>
            <span class="fee-amount">₹${t.fees.toLocaleString()}</span>
          </div>
          <div class="card-actions">
           ${!t.claimed ? `<button onclick="claimProfile('${t.id}')" class="claim-btn" style="background:#f1f3f4; color:#333; padding:8px 12px; border:none; border-radius:8px; font-weight:600; cursor:pointer; font-size:0.85rem;">👤 Claim</button>` : ''}
           <a href="${whatsappLink}" 
   target="_blank"
   class="whatsapp-btn"
   data-name="${t.name}"
   data-link="${whatsappLink}"
   data-id="${t.id}">
   WhatsApp
</a>
          </div>
        </div>
      </div>
    `;
  }).join('');
}

// ------- CLAIM PROFILE (OTP ENABLED) -------
let recaptchaVerifier = null;
let profileConfirmationResult = null;
let pendingClaimTutorId = null;

async function claimProfile(tutorId) {
  let currentUser = auth.currentUser;
  if (!currentUser) {
    try {
      currentUser = await loginUser();
    } catch (e) {
      alert('You must log in to claim a profile.');
      return;
    }
  }

  const tutor = allTutors.find(t => t.id === tutorId);
  if (!tutor) {
    alert("Tutor data not found. Please refresh.");
    return;
  }

  if (!confirm("Are you sure you want to claim this profile?")) return;

  // Format assumed Indian phone number (standardizing to E164 format)
  // Ensure we strip out zero or 91 if someone typed it casually
  let rawPhone = tutor.phone.replace(/\D/g, '');
  if (rawPhone.length === 10) rawPhone = '91' + rawPhone;
  const targetPhone = "+" + rawPhone;

  // Optimization: If their Google Auth account already linked precisely this phone number safely.
  if (currentUser.phoneNumber === targetPhone) {
      return executeClaim(tutorId, currentUser.uid);
  }

  // Setup invisible RecaptchaVerifier on the fly
  if (!recaptchaVerifier) {
      if (!document.getElementById('recaptcha-container')) {
          const rc = document.createElement('div');
          rc.id = 'recaptcha-container';
          document.body.appendChild(rc);
      }
      try {
          recaptchaVerifier = new firebase.auth.RecaptchaVerifier('recaptcha-container', {
              'size': 'invisible'
          });
      } catch (err) {
          console.error("Failed placing recaptcha:", err);
      }
  }

  try {
    // Send SMS implicitly links number. If linked by someone else, throws an error which prevents fraud.
    profileConfirmationResult = await currentUser.linkWithPhoneNumber(targetPhone, recaptchaVerifier);
    pendingClaimTutorId = tutorId;
    
    // Display Modal UI
    let modal = document.getElementById('otpModalBackdrop');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'otpModalBackdrop';
        modal.className = 'otp-backdrop';
        modal.innerHTML = `
          <div class="otp-modal">
            <h3>Verify it's you</h3>
            <p>We've sent a 6-digit code to your phone number to verify this claim.</p>
            <input type="text" id="otpInput" class="otp-input" placeholder="000000" maxlength="6" />
            <button onclick="verifyOTP()" class="otp-btn">Verify & Claim</button>
            <button onclick="closeOTPModal()" class="otp-cancel">Cancel</button>
          </div>
        `;
        document.body.appendChild(modal);
    }
    
    modal.style.display = 'flex';
    const inp = document.getElementById('otpInput');
    if(inp) { inp.value = ''; inp.focus(); }
  } catch (err) {
    console.error("Error sending OTP:", err);
    if(err.code === 'auth/credential-already-in-use') {
        alert('This phone number is already linked to another account.');
    } else {
        alert('Failed to send OTP. ' + err.message);
    }
  }
}

async function verifyOTP(fallbackCode) {
    let code = fallbackCode;
    if (typeof code !== 'string') {
        const input = document.getElementById('otpInput');
        if (input) code = input.value.trim();
    }

    if (!code || code.length < 6) {
        alert("Please enter a valid OTP code.");
        return;
    }

    try {
        await profileConfirmationResult.confirm(code);
        closeOTPModal();
        await executeClaim(pendingClaimTutorId, auth.currentUser.uid);
    } catch (err) {
        console.error("Invalid OTP", err);
        alert("Invalid or expired OTP. Please try again.");
    }
}

function closeOTPModal() {
    const modal = document.getElementById('otpModalBackdrop');
    if (modal) modal.style.display = 'none';
    pendingClaimTutorId = null;
    profileConfirmationResult = null;
}

async function executeClaim(tutorId, userId) {
    try {
        await db.collection('tutors').doc(tutorId).update({
            claimed: true,
            claimedBy: userId
        });
        alert('Profile claimed successfully! You can now view your stats in the dashboard.');
        if (typeof fetchTutors === 'function') fetchTutors();
    } catch (err) {
        console.error("Error executing claim:", err);
        alert('Failed to securely claim profile. Check permissions.');
    }
}

// ------- SORT -------
function sortTutors(key, btnEl, rerender = true) {
  currentSortKey = key;
  if (btnEl) {
    document.querySelectorAll('.sort-btn').forEach(b => b.classList.remove('active'));
    btnEl.classList.add('active');
  }
  allTutors.sort((a, b) => {
    if (key === 'distance') {
      const da = a.distance ?? Infinity;
      const db_ = b.distance ?? Infinity;
      return da - db_;
    }
    if (key === 'rating') return b.rating - a.rating;
    if (key === 'fees') return a.fees - b.fees;
    return 0;
  });
  if (rerender) renderTutors(allTutors);
}

// ------- SEARCH / FILTER -------
function searchTutors() {
  const subjectQuery = document.getElementById('searchSubject')?.value.toLowerCase().trim() || '';
  const locationQuery = document.getElementById('searchLocation')?.value.toLowerCase().trim() || '';

  const filtered = allTutors.filter(t => {
    const matchSub = !subjectQuery || t.subject.toLowerCase().includes(subjectQuery);
    const matchLoc = !locationQuery || t.location.toLowerCase().includes(locationQuery);
    return matchSub && matchLoc;
  });

  renderTutors(filtered);

  const sub = document.querySelector('.section-sub');
  if (sub) sub.textContent = `Found ${filtered.length} tutor${filtered.length !== 1 ? 's' : ''} matching your search`;
}

function resetSearch() {
  if (document.getElementById('searchSubject')) document.getElementById('searchSubject').value = '';
  if (document.getElementById('searchLocation')) document.getElementById('searchLocation').value = '';
  renderTutors(allTutors);
  const sub = document.querySelector('.section-sub');
  if (sub) sub.textContent = 'Showing tutors sorted by distance from you';
}

// ------- UI HELPERS -------
function showLoading(show) {
  const el = document.getElementById('loadingState');
  if (el) el.style.display = show ? 'flex' : 'none';
}

function setSubmitLoading(loading) {
  const btn = document.getElementById('submitBtn');
  const text = document.getElementById('submitBtnText');
  const ldr = document.getElementById('submitLoader');
  if (!btn) return;
  btn.disabled = loading;
  text.style.display = loading ? 'none' : 'inline';
  ldr.style.display = loading ? 'inline-block' : 'none';
}

function showSuccess() {
  const form = document.getElementById('tutorForm');
  const msg = document.getElementById('successMsg');
  if (form) form.style.display = 'none';
  if (msg) msg.style.display = 'flex';
}

function showError(msg) {
  const el = document.getElementById('errorMsg');
  if (el) { el.textContent = msg; el.style.display = 'block'; }
}

function hideError() {
  const el = document.getElementById('errorMsg');
  if (el) el.style.display = 'none';
}

function renderStars(rating) {
  const full = Math.floor(rating);
  const half = rating % 1 >= 0.5 ? 1 : 0;
  const empty = 5 - full - half;
  return '★'.repeat(full) + (half ? '½' : '') + '☆'.repeat(empty);
}

function getAvatarColor(name) {
  const colors = ['#FF6B6B', '#4ECDC4', '#45B7D1', '#96CEB4', '#FFEAA7', '#DDA0DD', '#98D8C8', '#F7DC6F', '#BB8FCE', '#85C1E9'];
  let hash = 0;
  for (let c of name) hash = c.charCodeAt(0) + ((hash << 5) - hash);
  return colors[Math.abs(hash) % colors.length];
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
document.addEventListener('click', async function(e) {
  if (e.target.closest('.whatsapp-btn')) {
    e.preventDefault();

    const btn = e.target.closest('.whatsapp-btn');
    const name = btn.dataset.name;
    const link = btn.dataset.link;
    const tutorId = btn.dataset.id;

    console.log("WhatsApp clicked:", name);

    if (tutorId) {
      try {
        await db.collection('tutors').doc(tutorId).update({
          whatsappClicks: firebase.firestore.FieldValue.increment(1)
        });
      } catch(err) {
        console.error("Failed to increment clicks", err);
      }
    }

    if (typeof gtag !== 'undefined') {
      gtag('event', 'whatsapp_click', {
        event_category: 'engagement',
        event_label: name,
        tutor_name: name,
      });
    }

    setTimeout(() => {
      window.open(link, '_blank');
    }, 300);
  }
});