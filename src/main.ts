import './style.css';
import { App } from './demo/App';

const app = new App(document.getElementById('viewport')!, document.getElementById('ui')!);
// Exposed for end-to-end tests and console experimentation.
(window as unknown as { __app: App }).__app = app;
