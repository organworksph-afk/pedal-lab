import { useState } from 'react';
import { demoScore } from '../model/fixtures/demoScore';
import type { Score } from '../model/types';
import { isElectron } from '../platform/storage';
import { ScoreView } from './ScoreView';
import './styles.css';

export function App() {
  const [score] = useState<Score>(demoScore);
  const web = !isElectron();

  return (
    <div className="app">
      <header className="topbar">
        {web && (
          <a className="back" href="../">
            ← Pedal Lab
          </a>
        )}
        <div className="brand">
          <span className="brand-name">ORGANWORKS</span>
          <span className="brand-sub">SCORE</span>
        </div>
        <span className="milestone">Preview · Milestone 1</span>
      </header>

      <main className="workspace">
        <section className="paper">
          <h1 className="score-title">{score.title}</h1>
          <p className="score-composer">{score.composer}</p>
          <p className="score-tempo">♩ = {score.tempoBpm}</p>
          <ScoreView score={score} />
        </section>
      </main>
    </div>
  );
}
