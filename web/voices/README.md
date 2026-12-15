# 普通话教学录音

本目录 MP3 取自 [HanziGuru / pinyin-audio](https://github.com/hanziguru/pinyin-audio)，保留 dist 目录原始文件名和声调。上游声明限教学和非商业用途。仅供本地教学实验，勿打包进商用产品。上游未注明播音员身份。

播放与音节对应见 [demo.ts](../../src/web/demo.ts)。单音 ê 没有匹配的独立录音，保留合成例音。音频文件缺失时自动回退。发音动作是根据声学起止时间调整的教学示意，没有从录音直接测量舌位、咬合或肌肉活动。

## 英语与粤语例音

- 美式英语使用 Google 词典美式单词音频，来源为 https://ssl.gstatic.com/dictionary/static/sounds/20200429/{word}--_us_1.mp3 ，bed、hat、sit、yes 使用 20160317 版本。41 张卡片共用 38 个单词。
- 香港粤语使用 [Words.hk 应用的粤拼女声](https://github.com/AlienKevin/wordshk_app/tree/master/assets/jyutping_female)，保留粤拼和声调编号。56 张卡片共用 54 个音节。
- 只作本机发音学习参考。未确认主持人身份或商业再分发授权，请勿随商业产品发布。浏览器无法加载或解码时显示“合成例音”并使用原引擎。
