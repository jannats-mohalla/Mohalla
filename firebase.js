/* The only file that talks to Firebase. online.js uses these functions. */
window.connectBackend = async function (config) {
  const V = 'https://www.gstatic.com/firebasejs/13.5.1/';
  const [{ initializeApp }, A, F] = await Promise.all([
    import(V + 'firebase-app.js'), import(V + 'firebase-auth.js'), import(V + 'firebase-firestore.js')]);
  const app = initializeApp(config), auth = A.getAuth(app), db = F.getFirestore(app);
  const room = code => F.doc(db, 'rooms', code);
  const mine = () => F.collection(db, 'users', auth.currentUser.uid, 'matches');
  const shape = u => u && { uid: u.uid, guest: u.isAnonymous, name: u.displayName || 'Guest' };
  let listener = () => {};
  return {
    onUser(cb) { listener = cb; A.onAuthStateChanged(auth, u => cb(shape(u))); },
    async facebook() {
      const provider = new A.FacebookAuthProvider(), now = auth.currentUser;
      if (now && now.isAnonymous) {
        // keep the guest's records by attaching Facebook to the same account
        try {
          const { user } = await A.linkWithPopup(now, provider);
          await A.updateProfile(user, { displayName: user.providerData[0].displayName });
        } catch (e) {
          if (e.code !== 'auth/credential-already-in-use') throw e;
          await A.signInWithCredential(auth, A.FacebookAuthProvider.credentialFromError(e));
        }
      } else await A.signInWithPopup(auth, provider);
      listener(shape(auth.currentUser));
    },
    async guest(name) {
      const { user } = await A.signInAnonymously(auth);
      await A.updateProfile(user, { displayName: name });
      listener(shape(user));
    },
    signOut: () => A.signOut(auth),
    async getRoom(code) { const d = await F.getDoc(room(code)); return d.exists() ? d.data() : null; },
    /* change(currentData|null) returns the new whole document, or null to leave it alone */
    txRoom(code, change) {
      return F.runTransaction(db, async t => {
        const d = await t.get(room(code)), next = change(d.exists() ? d.data() : null);
        if (next) t.set(room(code), next);
        return next;
      });
    },
    watchRoom: (code, cb, fail) => F.onSnapshot(room(code), d => d.exists() && cb(d.data()), fail),
    async myRooms() {
      const q = F.query(F.collection(db, 'rooms'), F.where('members', 'array-contains', auth.currentUser.uid));
      return (await F.getDocs(q)).docs.map(d => ({ code: d.id, ...d.data() }));
    },
    saveMatch: (id, record) => F.setDoc(F.doc(mine(), id), { data: JSON.stringify(record), updated: Date.now() }),
    async listMatches() {
      const q = F.query(mine(), F.orderBy('updated', 'desc'), F.limit(30));
      return (await F.getDocs(q)).docs.map(d => JSON.parse(d.data().data));
    },
    async wipe() {
      const user = auth.currentUser;
      if (!user.isAnonymous) await A.reauthenticateWithPopup(user, new A.FacebookAuthProvider());
      for (const d of (await F.getDocs(mine())).docs) await F.deleteDoc(d.ref);
      for (const r of await this.myRooms()) if (r.host === user.uid) await F.deleteDoc(room(r.code));
      await A.deleteUser(user);
    }
  };
};
