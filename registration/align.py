"""Local rigid surface registration. Does not modify either input cloud."""
import json,sys,numpy as np,open3d as o3d
R=o3d.pipelines.registration

def cloud(file,voxel=.08):
    points=np.fromfile(file,dtype='<f4').reshape(-1,3).astype(np.float64)
    if len(points)<150 or not np.isfinite(points).all(): raise ValueError('Capture more overlapping surfaces before matching.')
    p=o3d.geometry.PointCloud(o3d.utility.Vector3dVector(points)).voxel_down_sample(voxel)
    if len(p.points)<120: raise ValueError('Not enough distinct surface detail. Scan a corner, floor and furniture.')
    p.estimate_normals(o3d.geometry.KDTreeSearchParamHybrid(radius=voxel*3,max_nn=40))
    features=R.compute_fpfh_feature(p,o3d.geometry.KDTreeSearchParamHybrid(radius=voxel*6,max_nn=100))
    return p,features

def align(reference,patch):
    target,tf=cloud(reference);source,sf=cloud(patch)
    normals=np.asarray(source.normals)
    normal_spread=np.linalg.eigvalsh(normals.T@normals/max(1,len(normals)))
    if normal_spread[0]<.018:
        return dict(usable=False,reason='The overlap is too flat or repetitive to locate reliably. Include a corner, floor and furniture.',candidates=[])
    candidates=[]
    for seed in range(6):
        o3d.utility.random.seed(seed+41)
        rough=R.registration_ransac_based_on_feature_matching(source,target,sf,tf,True,.16,R.TransformationEstimationPointToPoint(False),3,[R.CorrespondenceCheckerBasedOnEdgeLength(.9),R.CorrespondenceCheckerBasedOnDistance(.16)],R.RANSACConvergenceCriteria(120000,.999))
        if rough.fitness<.15: continue
        result=R.registration_icp(source,target,.12,rough.transformation,R.TransformationEstimationPointToPlane(),R.ICPConvergenceCriteria(max_iteration=70))
        matrix=result.transformation
        if matrix[1,1]<.97 or abs(np.linalg.det(matrix[:3,:3])-1)>.02: continue
        score=R.evaluate_registration(source,target,.08,matrix)
        candidate=dict(fitness=float(score.fitness),rmse_m=float(score.inlier_rmse),transform=matrix.flatten(order='F').tolist())
        if not any(np.linalg.norm(matrix[:3,3]-np.array(c['transform']).reshape(4,4,order='F')[:3,3])<.25 and np.linalg.norm(matrix[:3,:3]-np.array(c['transform']).reshape(4,4,order='F')[:3,:3])<.2 for c in candidates): candidates.append(candidate)
    candidates.sort(key=lambda c:(-c['fitness'],c['rmse_m']))
    if not candidates or candidates[0]['fitness']<.35 or candidates[0]['rmse_m']>.065:
        return dict(usable=False,reason='No reliable match. Capture more previously scanned surfaces from several directions.',candidates=candidates)
    ambiguous=len(candidates)>1 and candidates[1]['fitness']>=candidates[0]['fitness']-.04
    return dict(usable=not ambiguous,requires_review=True,reason='Several different positions fit similarly. Add more distinctive overlap.' if ambiguous else 'Proposed rigid alignment. Inspect the overlap before accepting.',candidates=candidates,source_points=len(source.points),reference_points=len(target.points))

if __name__=='__main__':
    try: print(json.dumps(align(sys.argv[1],sys.argv[2])),flush=True)
    except Exception as e: print(json.dumps(dict(usable=False,error=str(e))),flush=True);sys.exit(1)
