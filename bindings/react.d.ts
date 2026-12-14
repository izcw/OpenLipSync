import type {ReactElement,HTMLAttributes} from 'react';
import type {Props} from './props.js';
export * from './props.js';
export function OpenLipSync(props:Props & Omit<HTMLAttributes<HTMLDivElement>,keyof Props|'children'>):ReactElement;
