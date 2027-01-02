/** Entry and exit are the same duration. Gesture release uses the remaining
 * actual distance rather than skipping or restarting the outgoing screen. */
export const detailMotionSeconds=.26;
export const detailMotionEase:[number,number,number,number]=[.22,.76,.23,1];

/** Critically damped spring normalized to the shared transition duration.
 * Input velocity is in px/s; the bounded initial direction never overshoots
 * the destination. The final frame is exactly the destination, at t=1. */
export function releaseSpringEase(delta:number,velocity:number,duration=detailMotionSeconds){
  const omega=8;
  const v=Math.min(omega,Math.max(0,Math.sign(delta)*velocity*duration/Math.max(.001,Math.abs(delta))));
  const curve=(t:number)=>1-(1+(omega-v)*t)*Math.exp(-omega*t);
  const end=curve(1);
  return (t:number)=>t<=0?0:t>=1?1:Math.max(0,Math.min(1,curve(t)/end));
}
