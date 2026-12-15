"""General American example words and articulatory targets for the en-us voice."""
from .mandarin import NEUTRAL, REST_LIPS, gesture, lip_goal

GROUPS = {
    '元音': dict(zip('i ɪ ɛ æ ɑ ɔ ʊ u ʌ ə ɝ ɚ'.split(),
                     'feet sit bed cat father saw book boot cup about bird teacher'.split())),
    '双元音': dict(zip('eɪ aɪ ɔɪ aʊ oʊ'.split(), 'day light boy now go'.split())),
    '辅音': dict(zip('p b t d k ɡ f v θ ð s z ʃ ʒ h tʃ dʒ m n ŋ l ɹ w j'.split(),
                     'pie buy tea day key go fan van thin this sip zip she vision hat chip jaw map no sing light red we yes'.split()))
}
# Parameters use the same mouth-width units as the Mandarin teaching rig.
# Apex, blade, dorsum, front/back gesture; aperture, spread, purse, lip contact.
TARGETS = {
    'θ': ((.30,.32,.10,.97),(.105,1.02,0.,0.)),
    'ð': ((.30,.32,.10,.97),(.105,1.02,0.,0.)),
    'ɹ': ((.26,.61,.55,-.73),(.10,.86,.044,0.)),
    'ɚ': ((.28,.49,.49,-.56),(.115,.95,.021,0.)),
    'ɐ': ((.08,.20,.40,-.07),(.135,.99,0.,0.)),
    'ɝ': ((.31,.55,.56,-.61),(.15,.92,.035,0.)),
    'ʃ': ((.43,.75,.28,-.35),(.09,.88,.06,0.)),
    'ʒ': ((.43,.75,.28,-.35),(.09,.88,.06,0.)),
    'ɪ': ((.06,.51,.45,.32),(.13,1.055,0.,0.)),
    'ʊ': ((.07,.21,.62,-.21),(.14,.84,.067,0.)),
    'ʌ': ((.04,.16,.29,.02),(.245,1.00,0.,0.)),
    'æ': ((.04,.31,.14,.37),(.34,1.09,0.,0.)),
    'h': (NEUTRAL,(.15,1.,0.,0.)),
}
HINTS = {
    'θ':'舌尖前伸至上下门齿之间，留出送气的窄缝。',
    'ð':'舌尖位置接近 /θ/，发音时声带振动。',
    'ɹ':'示范聚舌式美式 r：舌身收拢抬起，舌尖与上腭留隙。',
    'ɝ':'重读儿化元音，保持美式 r 的舌身收拢。','ɚ':'非重读儿化元音，开口较小。',
    'v':'上齿轻触下唇，声带振动。','f':'上齿轻触下唇，摩擦送气。',
    'ʃ':'舌面靠近齿龈后方，嘴唇略圆。','ʒ':'保持齿龈后方的窄缝，声带振动。'
}

def segments(phone):
    p=phone.replace('ˈ','').replace('ˌ','').replace('ː','').replace('ʰ','')
    sequence={'eɪ':['e','ɪ'],'aɪ':['a','ɪ'],'aʊ':['a','ʊ'],'ɔɪ':['ɔ','ɪ'],
              'oʊ':['o','ʊ'],'tʃ':['t','ʃ'],'dʒ':['d','ʒ'],'ɪɹ':['ɪ','ɹ']}.get(p,[p])
    poses=[]
    for item in sequence:
        item={'ɡ':'g','ɜ':'ɝ','v':'f','ɫ':'l','ɾ':'d'}.get(item,item)
        if item=='j':
            poses.append((gesture('i'),lip_goal('i')))
        elif item in TARGETS:
            poses.append(TARGETS[item])
        else:
            poses.append((gesture(item),lip_goal(item)))
    return poses
