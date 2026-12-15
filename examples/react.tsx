import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { OpenLipSync, type Quality } from 'openlipsync-browser/react';

function Example() {
  const [gap, setGap] = useState(0),
    [quality, setQuality] = useState<Quality>('balanced'),
    [show, setShow] = useState(true);
  return (
    <>
      <h2>React</h2>
      {show && <OpenLipSync input={{ pose: { gap } }} quality={quality} onError={console.error} />}
      <label>
        开口
        <input
          type="range"
          min="0"
          max=".32"
          step=".01"
          value={gap}
          onChange={(e) => setGap(e.target.valueAsNumber)}
        />
      </label>
      <select aria-label="合成方案" value={quality} onChange={(e) => setQuality(e.target.value as Quality)}>
        <option value="basic">唇部形变</option>
        <option value="balanced">素材融合</option>
        <option value="detail">精细渲染</option>
      </select>
      <button onClick={() => setShow(!show)}>{show ? '卸载' : '挂载'}</button>
    </>
  );
}
createRoot(document.querySelector('#react')!).render(
  <React.StrictMode>
    <Example />
  </React.StrictMode>,
);
