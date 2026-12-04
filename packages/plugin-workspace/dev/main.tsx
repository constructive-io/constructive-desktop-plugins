import './dev.css';

import { createRoot } from 'react-dom/client';

import WorkspaceScreen from '../src/workspace-screen.tsx';

// Browser harness for the prototype. Desktop supplies its own theme and frame.
createRoot(document.getElementById('root')).render(<WorkspaceScreen />);
