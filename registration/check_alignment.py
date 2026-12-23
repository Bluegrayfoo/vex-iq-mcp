import numpy as np,os,sys
sys.path.insert(0,'registration')
from align import align
rng=np.random.default_rng(123)
points=[]
# Three perpendicular room surfaces and several unequal boxes.
for axis,extent,offset in [(1,[6,0,5],[0,0,0]),(0,[0,3,5],[0,0,0]),(2,[6,3,0],[0,0,0])]:
 p=rng.random((1800,3))*extent+offset;points.append(p)
for origin,size in [([1,0,.8],[1.2,.7,.6]),([3.6,0,2],[.5,1.4,.8]),([2,0,3.7],[1.8,.4,.5])]:
 for axis in range(3):
  for side in [0,1]:
   p=rng.random((300,3))*size+origin;p[:,axis]=origin[axis]+size[axis]*side;points.append(p)
ref=np.concatenate(points)
theta=.63;c,s=np.cos(theta),np.sin(theta);R=np.array([[c,0,s],[0,1,0],[-s,0,c]])
T=np.eye(4);T[:3,:3]=R;T[:3,3]=[1.3,.2,-1.7]
patch=(ref-T[:3,3])@R+rng.normal(0,.002,ref.shape)
os.makedirs('/tmp/rho-alignment-test',exist_ok=True)
ref.astype('<f4').tofile('/tmp/rho-alignment-test/ref.f32');patch.astype('<f4').tofile('/tmp/rho-alignment-test/patch.f32')
result=align('/tmp/rho-alignment-test/ref.f32','/tmp/rho-alignment-test/patch.f32')
print(result,flush=True)
assert result['usable'],result
estimate=np.array(result['candidates'][0]['transform']).reshape(4,4,order='F')
error=np.linalg.norm(estimate[:3,3]-T[:3,3]);print('translation error meters',error,flush=True)
assert error<.05
# A single wall must be refused as geometrically ambiguous.
flat=rng.random((3000,3));flat[:,2]=0;flat.astype('<f4').tofile('/tmp/rho-alignment-test/flat.f32')
assert not align('/tmp/rho-alignment-test/ref.f32','/tmp/rho-alignment-test/flat.f32')['usable']
print('Known transform and planar ambiguity rejection: PASS',flush=True)
