# Anatomy model attribution

BodyParts3D / Anatomography, © The Database Center for Life Science (DBCLS).
https://lifesciencedb.jp/bp3d/

- Version: BodyParts3D / Anatomography 4.3 (object set 4.3, ontology tree FMA3.0).
- Model/data license: [Creative Commons Attribution-Share Alike 2.1 Japan](https://creativecommons.org/licenses/by-sa/2.1/jp/deed.en) ([legal code](https://creativecommons.org/licenses/by-sa/2.1/jp/legalcode)), as stated by the [original service](https://lifesciencedb.jp/bp3d/info/index.html#License) for contour data and rendered images.
- Source meshes: supplied through the public [olivercase/body_parts_3d_api](https://github.com/olivercase/body_parts_3d_api) mirror at commit `fd527e6f4daf732fd814314d9257df5877b844bc`, each checked against its Git LFS SHA-256 and the official 4.3 concept-to-element table.
- Retrieved: 2026-10-16.
- Full hashes and source-to-runtime mapping: [manifest.json](manifest.json).
- Original work: Mitsuhashi et al., “BodyParts3D: 3D structure database for anatomical concepts”, Nucleic Acids Research 37 (2009), D782–D785. [DOI](https://doi.org/10.1093/nar/gkn613).

Changes by OrganUI (2026): selected 33 meshes, one per structure, by source concept, triangulated faces, recentered and uniformly scaled coordinates, changed axes from Z-up to Y-up, recomputed smooth normals, assigned illustrative colors, and converted OBJ to GLB. No decimation or invented anatomy.

`public/models/teeth.glb` and screenshots of it are adaptations distributed under the same CC BY-SA 2.1 Japan license. The MIT license for original application code does not relicense them. Preserve this attribution, the license link, and the modification notice when redistributing. Neither DBCLS nor the mirror author endorses this demonstration. The source notes that the database can contain missing or incorrect anatomical representations.
DigitalMuseum 实验使用 OrganUI f2cfe96f19dba7ec3982f2b06e6a34a1f6670450 的 GLB，运行时选取牙齿和牙龈、变换坐标、绑定下颌并调整光照。牙科模型及其衍生渲染沿用 CC BY-SA 2.1 Japan。

`tongue.glb` derives from BodyParts3D 4.3 Tongue (FMA54640, FJ2761, BP23790), © DBCLS, under the same CC BY-SA 2.1 Japan license. [Pinned source OBJ](https://media.githubusercontent.com/media/olivercase/body_parts_3d_api/fd527e6f4daf732fd814314d9257df5877b844bc/meshes/FJ2761_BP23790_FMA54640_Tongue.obj). Source SHA-256: 707d87fdd5b29147724d013b18f98e7eeab2d71bceec9490cf14784c63117e34. The experiment applied two subdivision passes, recalculated vertex normals, converted to GLB in the shared dental coordinate system, and added tongue articulation weights at runtime. The tongue topology has 4,260 vertices and 8,384 triangles.

当前实验展示的 28 颗牙冠、牙龈及口腔顶底面由本地参数化牙弓生成。teeth.glb 保留为原始解剖参考，运行时加载 tongue.glb 驱动舌体。

解剖视图的组织分层参考 OpenStax《Anatomy and Physiology 2e》的[口腔图与矢状切面](https://openstax.org/books/anatomy-and-physiology-2e/pages/23-3-the-mouth-pharynx-and-esophagus)。唇和颊部为软组织，硬腭、软腭和口底具有不同轮廓。为使旋转预览封闭，实验在口咽方向设置了截断壁。人体口腔向后与口咽相通。

“颊肌与神经”在解剖视图中标出颊肌表面及面神经颊支的简化走行，供识别组织层次。面神经分支具有个体差异。角色控制点用于形变，神经示意线用于观察。[面神经颊支与颊部感觉神经的解剖关系](https://pubmed.ncbi.nlm.nih.gov/15125049/)
显示半剖时使用原始舌体的正中矢状截线。运行时闭合了原扫描表面的八处小边界，新增顶点随原舌体一起形变。
