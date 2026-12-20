import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/geist/wght.css';
import '@fontsource-variable/geist-mono/wght.css';
import './styles/tokens.css';
import './styles/base.css';
import './styles/components.css';
import './styles/shell.css';
import './styles/screens.css';
import App from './App.jsx';
import { completeSignIn } from './lib/auth.js';

// Finish a Cognito sign-in redirect (if this load is one) before the first render.
const signInError = await completeSignIn();
if (signInError) sessionStorage.setItem('blanketrun.signinError', signInError);

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
