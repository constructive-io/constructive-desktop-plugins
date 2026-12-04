import './dev.css';

import { createRoot } from 'react-dom/client';

import DataStudioScreen from '../src/data-studio-screen.tsx';

// Browser harness. Desktop supplies its own theme and frame.
createRoot(document.getElementById('root')).render(<DataStudioScreen />);
