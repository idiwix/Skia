import { HUD } from './components/HUD';
import { MountainScene } from './scene/MountainScene';

export function App() {
  return (
    <main className="app-shell">
      <div className="canvas-host">
        <MountainScene />
      </div>
      <HUD />
    </main>
  );
}

export default App;
