import { createElement, useEffect, useRef } from 'react';
import { mount } from './session.js';
import type { HTMLAttributes, ReactElement } from 'react';
import type { Props } from './props.js';
export type * from './props.js';
type ComponentProps = Props & Omit<HTMLAttributes<HTMLDivElement>, keyof Props | 'children'>;

export function OpenLipSync({
  profile,
  sdkUrl,
  input,
  quality,
  onReady,
  onError,
  ...attrs
}: ComponentProps): ReactElement {
  const host = useRef<HTMLDivElement>(null),
    session = useRef<ReturnType<typeof mount> | null>(null),
    events = useRef<Pick<Props, 'onReady' | 'onError'>>({});
  useEffect(() => {
    events.current = { onReady, onError };
  }, [onReady, onError]);
  useEffect(() => {
    if (!host.current) return;
    const current = mount(
      host.current,
      { profile, sdkUrl },
      {
        ready: (player) => events.current.onReady?.(player),
        error: (error) => (events.current.onError ?? console.error)(error),
      },
    );
    session.current = current;
    return () => {
      session.current = null;
      current.dispose();
    };
  }, [profile, sdkUrl]);
  useEffect(() => {
    session.current?.update(input, quality);
  }, [profile, sdkUrl, input, quality]);
  return createElement('div', { ...attrs, ref: host });
}
