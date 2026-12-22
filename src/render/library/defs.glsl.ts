import { A, P, D, H, CEIL, HALL_HW, SHAFT_A, PASS_DOOR, STAIR_X, STAIR_Z, STAIR_R } from '../../world/layout';
import { LAYERS } from '../textures';

// 館内のシェーダーで共有する寸法と、質感の絵の番号。

export const f = (x: number) => x.toFixed(5);

export const defs = /* glsl */ `
#define A_ ${f(A)}
#define P_ ${f(P)}
#define D_ ${f(D)}
#define H_ ${f(H)}
#define CEIL_ ${f(CEIL)}
#define HHW ${f(HALL_HW)}
#define SHAFT ${f(SHAFT_A)}
#define PD0 ${f(PASS_DOOR.x0)}
#define PD1 ${f(PASS_DOOR.x1)}
#define PDH ${f(PASS_DOOR.h)}
#define STX ${f(STAIR_X)}
#define STZ ${f(STAIR_Z)}
#define STR ${f(STAIR_R)}
${LAYERS.map((l, i) => `#define L_${l.id} ${i}.0\n#define S_${l.id} vec2(${f(l.w)}, ${f(l.h)})`).join('\n')}
`;
