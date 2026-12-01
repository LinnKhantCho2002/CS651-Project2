import 'bootstrap/dist/js/bootstrap.bundle.min.js';
import {onAuthStateChanged} from 'firebase/auth';
import {accountLabel, loadPublicClient} from './auth.jsx';
import {initializePublicAnalytics} from './telemetry.js';

const account = document.querySelector('.login-link');
if (account) {
  loadPublicClient().then(({auth}) => {
    if (auth) onAuthStateChanged(auth, user => { account.textContent = accountLabel(user); });
    else account.textContent = 'Login';
  }).catch(() => { /* The Account link still opens sign-in if configuration is unavailable. */ });
} else {
  initializePublicAnalytics();
}
