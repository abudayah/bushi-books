import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Amplify } from 'aws-amplify';
import '@aws-amplify/ui-react/styles.css';
import './styles.css';
import { getAmplifyOutputs } from './api';
import App from './App';

const outputs = getAmplifyOutputs();
if (outputs) {
  Amplify.configure(outputs as Parameters<typeof Amplify.configure>[0]);
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
