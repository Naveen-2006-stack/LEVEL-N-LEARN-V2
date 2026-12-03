import React from 'react';
import {
  Play, Flame, Target, Crown, Zap, Calendar, Mountain, Trophy, Star, BookOpen, Moon, Rocket, Lock, Award,
} from 'lucide-react';
import { useT } from '../../i18n/index.jsx';

const ICONS = {
  play: Play, flame: Flame, target: Target, crown: Crown, zap: Zap, calendar: Calendar, mountain: Mountain,
  trophy: Trophy, star: Star, book: BookOpen, moon: Moon, rocket: Rocket,
};

const fmt = (iso) => { try { return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }); } catch { return ''; } };

export function BadgeGrid({ badges }) {
  const t = useT();
  const earned = badges.filter((b) => b.earned).length;
  return (
    <section aria-labelledby="badges-title" className="badge-section">
      <h2 id="badges-title">{t('prog.badges')} <span className="small">{t('prog.badgesEarned', { earned, total: badges.length })}</span></h2>
      <ul className="badge-grid">
        {badges.map((b) => {
          const Icon = b.earned ? (ICONS[b.icon] || Award) : Lock;
          return (
            <li key={b.id} className={`badge-tile${b.earned ? ' is-earned' : ' is-locked'}`} data-badge={b.id}>
              <span className="badge-icon" aria-hidden="true"><Icon /></span>
              <strong>{b.name}</strong>
              <span className="small">{b.earned ? t('prog.earnedOn', { date: fmt(b.earnedAt) }) : t('prog.locked', { desc: b.description })}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export default BadgeGrid;
