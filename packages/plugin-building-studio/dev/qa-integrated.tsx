import './style.css';
import {createRoot} from 'react-dom/client';
import WorkspaceScreen from '@constructive-desktop/plugin-workspace/screen';
import {buildingExtension} from '../src/extension';
import {inspectorExtension} from '../../plugin-inspector/src';
import {parametersExtension} from '../../plugin-parameters/src';
createRoot(document.getElementById('root')!).render(<WorkspaceScreen extensions={[buildingExtension,inspectorExtension,parametersExtension]} initialLayout="zen"/>);
