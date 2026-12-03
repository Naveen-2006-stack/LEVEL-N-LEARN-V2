import React, { useMemo } from 'react';
import QRCode from 'qrcode';
import { useT } from '../../i18n/index.jsx';
import '../../styles/pages/projector.css';

/**
 * Join-by-QR: encodes `${origin}/join/${pin}`. The code is generated client-side and
 * drawn as an inline SVG path (no image service, no data: or blob: URL, so the CSP is
 * untouched). Colors come from the constant light/dark "paper" tokens so the code
 * stays scannable in dark mode too.
 */
export function joinUrlFor(pin) {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  return `${origin}/join/${pin}`;
}

export function QrJoin({ pin, size = 176, showLink = true, className = '' }) {
  const t = useT();
  const url = joinUrlFor(pin);
  const model = useMemo(() => {
    try {
      const qr = QRCode.create(url, { errorCorrectionLevel: 'M' });
      const n = qr.modules.size;
      const data = qr.modules.data;
      let d = '';
      for (let y = 0; y < n; y += 1) {
        let x = 0;
        while (x < n) {
          if (data[y * n + x]) {
            let run = 1;
            while (x + run < n && data[y * n + x + run]) run += 1;
            d += `M${x} ${y}h${run}v1h-${run}z`;
            x += run;
          } else {
            x += 1;
          }
        }
      }
      return { n, d };
    } catch (e) {
      return null;
    }
  }, [url]);

  if (!model) return null;
  const quiet = 3;
  const span = model.n + quiet * 2;
  return (
    <figure className={`qr-join ${className}`.trim()} data-testid="qr-join">
      <svg
        className="qr-svg"
        role="img"
        aria-label={t('qr.aria', { url })}
        width={size}
        height={size}
        viewBox={`${-quiet} ${-quiet} ${span} ${span}`}
        shapeRendering="crispEdges"
      >
        <rect x={-quiet} y={-quiet} width={span} height={span} className="qr-bg" />
        <path d={model.d} className="qr-fg" />
      </svg>
      <figcaption>
        {t('qr.scan')}
        {showLink && <span className="qr-link">{url.replace(/^https?:\/\//, '')}</span>}
      </figcaption>
    </figure>
  );
}

export default QrJoin;
