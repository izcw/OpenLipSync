"""Hong Kong Cantonese example syllables in Jyutping."""
from .mandarin import gesture, lip_goal, REST_LIPS

GROUPS = {
    '声母例字': dict(zip('b p m f d t n l g k ng h gw kw w z c s j'.split(),
                     '巴怕媽花打他你啦家卡牙蝦瓜誇蛙渣叉沙衣')),
    '韵母例字': {'aa':'巴','i':'衣','u':'烏','e':'啤','o':'多','oe':'靴','yu':'書',
              'ai':'雞','aai':'街','au':'狗','aau':'包','oi':'開','ou':'高','iu':'腰','ui':'杯',
              'eoi':'水','am':'心','aan':'山','aang':'坑','ing':'星','ung':'風','ong':'江',
              'ap':'汁','aat':'八','ak':'北','ik':'色','uk':'屋','oek':'腳','yut':'月',
              'm（自成音节）':'唔','ng（自成音节）':'五'},
    '六声对照': dict(zip(('si'+str(n) for n in range(1,7)),'詩史試時市事'))
}

def segments(phone):
    p=phone.replace('ˈ','').replace('ˌ','').replace('ː','').replace('ʰ','').replace('̩','').replace('nɡ','ŋ').replace('ɡ','g')
    parts=[]
    while p:
        key=next((k for k in ('yu','aa','oe','eo','gw','kw','ts') if p.startswith(k)),p[0])
        p=p[len(key):]
        item={'aa':'a','a':'ə','e':'ɛ','o':'ɔ','yu':'y','oe':'e','eo':'ə',
              'c':'ts','z':'ts','g':'k','gw':'k','kw':'k','j':'i'}.get(key,key)
        lips={'a':(.21,1.,0.,0.),'oe':(.18,.79,.08,0.),'eo':(.12,.84,.065,0.),
              'gw':(.07,.77,.08,0.),'kw':(.07,.77,.08,0.)}.get(key,lip_goal(item))
        if item == 'ŋ' and parts:
            previous = parts[-1][1]
            lips = (.061, 1 + .45 * (previous[1] - 1), .38 * previous[2], 0.)
        parts.append((gesture(item),lips))
    return parts or [(gesture(''),REST_LIPS)]

def hint(key):
    if key in GROUPS['六声对照']:
        return '同为 si 音节，比较六个声调的音高走向。舌位和唇形主要由声母、韵母决定。'
    if key in GROUPS['韵母例字']:
        if key.endswith(('p','t','k')):
            return '先发韵腹，韵尾短促收住。-p 合唇，-t 舌尖闭塞，-k 舌后部闭塞。'
        return '跟随例字观察韵腹和韵尾的连续变化。'
    return '跟随例字观察声母的成阻、释放和进入韵母的过程。'
