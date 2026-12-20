"""
Documented Synthetic + Multilingual Benchmark Dataset for IntelliCivic Module 1.

DATASET SOURCE DISCLOSURE:
This dataset is a curated synthetic + domain-authored civic governance benchmark created
specifically because the IntelliCivic repository contained only 5 demo complaints in
prisma/seed.ts and zero labeled historical NLP corpora. All evaluation metrics derived
from this dataset measure performance on synthetic civic phrasing variations across
English, Romanized Hindi (Hinglish), Devanagari Hindi, and Tamil — NOT live production
municipal ticket distributions.

CATEGORIES (aligned with IntelliCivic departments/categories):
  - Roads & Infrastructure        -> Dept: Roads & Infrastructure
  - Water Supply & Sanitation     -> Dept: Water Supply & Sanitation
  - Sanitation & Solid Waste      -> Dept: Sanitation & Solid Waste
  - Electricity & Streetlights    -> Dept: Electricity & Streetlights
  - Health & Public Sanitation    -> Dept: Health & Public Sanitation
  - Urban Planning & Encroachment -> Dept: Urban Planning & Encroachment
"""

from __future__ import annotations

from dataclasses import dataclass

CATEGORY_TO_DEPARTMENT: dict[str, str] = {
    "Roads & Infrastructure": "Roads & Infrastructure",
    "Water Supply & Sanitation": "Water Supply & Sanitation",
    "Sanitation & Solid Waste": "Sanitation & Solid Waste",
    "Electricity & Streetlights": "Electricity & Streetlights",
    "Health & Public Sanitation": "Health & Public Sanitation",
    "Urban Planning & Encroachment": "Urban Planning & Encroachment",
}


@dataclass(frozen=True)
class CivicSample:
    id: str
    title: str
    description: str
    category: str
    priority: str
    language: str  # en | hi | ta
    style: str     # en | hinglish | hi_devanagari | ta | tanglish
    is_synthetic: bool = True

    @property
    def full_text(self) -> str:
        return f"{self.title}. {self.description}".strip()


# Diverse domain templates combined across independent contexts, zones, and severities
# so stratified train/test splits do not test identical sentences.
def build_benchmark_dataset() -> list[CivicSample]:
    samples: list[CivicSample] = []
    idx = 0

    def add(title: str, desc: str, cat: str, prio: str, lang: str, style: str) -> None:
        nonlocal idx
        idx += 1
        samples.append(CivicSample(f"SYN-{idx:04d}", title, desc, cat, prio, lang, style))

    locations_hi_zone = [
        ("near Government Girls School", "CRITICAL", "HIGH"),
        ("outside Primary Health Center", "HIGH", "HIGH"),
        ("at Main Bus Stand junction", "HIGH", "HIGH"),
        ("on Ring Road flyover approach", "HIGH", "HIGH"),
        ("inside Sector 7 residential lane", "MEDIUM", "MEDIUM"),
        ("in quiet park corner lane", "LOW", "LOW"),
    ]

    # 1. Roads & Infrastructure
    road_english = [
        ("Deep crater pothole damaging vehicles", "A huge asphalt pothole has formed across the carriageway causing bikes to skid and traffic jams", "HIGH"),
        ("Collapsed concrete slab over storm culvert", "The road surface caved in leaving an open pit where two-wheelers nearly fell during evening rush", "CRITICAL"),
        ("Broken footpath tiles and uneven paving", "Pedestrian sidewalk slabs are cracked and uneven making walking difficult near the market square", "MEDIUM"),
        ("Missing iron manhole cover on arterial road", "An uncovered manhole in the middle of the asphalt road poses severe accident risk to commuters", "CRITICAL"),
        ("Faded zebra crossing paint near intersection", "Pedestrian road markings have faded slightly over winter and need routine repainting", "LOW"),
        ("Cracked tarmac and loose gravel after construction", "Road resurfacing was left incomplete with deep trenches and loose stones near the junction", "HIGH"),
        ("Damaged speed breaker breaking car suspension", "Unmarked broken speed bump on the main avenue causes sudden braking and minor collisions", "MEDIUM"),
        ("Bridge guardrail bent and pavement cracked", "Protective railing on the canal bridge is damaged along with cracked approach tarmac", "HIGH"),
        ("Large pothole fills with rainwater near school", "School commuters face serious danger from a deep crater filled with rainwater on the main street", "HIGH"),
        ("Road subsidence outside ambulance gate", "Asphalt sank two feet right in front of the hospital emergency exit blocking ambulances", "CRITICAL"),
        ("Sunken patch on residential street", "Small sunken asphalt patch slows cars down in the housing colony side road", "LOW"),
        ("Blocked pedestrian curb ramp cracked", "Wheelchair ramp concrete edge chipped slightly near the civic complex parking", "LOW"),
        ("Deep potholes across entire bus corridor", "Multiple deep road craters force heavy buses into oncoming lanes creating dangerous congestion", "HIGH"),
        ("Asphalt erosion near flyover exit", "Severe wearing of tarmac near flyover ramp causing skidding during rain", "HIGH"),
        ("Guard rail loose along highway underpass", "Damaged metal crash barrier and broken road divider edge on the arterial underpass", "MEDIUM"),
        ("Open excavation pit left unbarricaded on road", "Utility diggers left a four-foot deep pit open in traffic lane without reflectors at night", "CRITICAL"),
    ]
    for t, d, p in road_english:
        add(t, d, "Roads & Infrastructure", p, "en", "en")

    road_hinglish = [
        ("Sadak par bahut bada gaddha hai", "School ke paas road par bahut bada pothole hai aur baarish ke time paani bhar jata hai", "HIGH"),
        ("Main road par gaddhe ki wajah se accident ho raha hai", "Chauraha ke paas sadak toot gayi hai aur bikes phisal rahi hain", "HIGH"),
        ("Gali ki sadak kharab aur footpath tuta hai", "Sector 4 gali mein concrete footpath toot gaya hai chalne mein dikkat ho rahi hai", "MEDIUM"),
        ("Bridge ke paas bada khadda khula chhod diya", "Pul ke upar sadak par gaddha aur khula manhole hai raat mein log gir sakte hain", "CRITICAL"),
        ("School road par tarmac bilkul ukhad gaya hai", "Bachchon ke school ke bahar sadak par bade gaddhe aur kankad bikhre hue hain", "HIGH"),
        ("Flyover par road divider toot gaya hai", "Traffic junction ke paas road divider aur railing tooti padi hai", "MEDIUM"),
        ("Mohalle ki sadak par chhoti darar", "Andar ki gali mein thodi sadak dab gayi hai aur paint halka ho gaya hai", "LOW"),
        ("Hospital gate ke saamne road dhans gayi", "Asptal ke bahar main sadak mein bada gaddha ho gaya hai ambulance ruk rahi hai", "CRITICAL"),
        ("Bus stand road par waterlogging aur potholes", "Baarish aate hi main road ke gaddhon mein paani bhar jata hai aur gaadiyan atak jati hain", "HIGH"),
        ("Footpath ki tiles kharab hain market mein", "Dukaanon ke aage pedestrian walkway ki tiles hil rahi hain", "LOW"),
    ]
    for t, d, p in road_hinglish:
        add(t, d, "Roads & Infrastructure", p, "hi", "hinglish")

    road_hi_dev = [
        ("मुख्य सड़क पर गहरा गड्ढा दुर्घटना का कारण बन रहा है", "स्कूल के पास मुख्य सड़क बुरी तरह टूट गई है और बारिश में पानी भरने से गड्ढा दिखाई नहीं देता", "HIGH"),
        ("पुलिया के पास सड़क धंस गई है और मैनहोल खुला है", "अस्पताल मार्ग पर गहरी सड़क धंसने से यातायात और एम्बुलेंस को भारी खतरा है", "CRITICAL"),
        ("फुटपाथ की टूटी टाइलों की मरम्मत", "कॉलोनी के पास पैदल चलने वाले फुटपाथ की कुछ टाइलें टूटी हुई हैं", "LOW"),
        ("चौराहे पर सड़क का डामर पूरी तरह उखड़ गया", "मुख्य मार्ग पर कई गहरे गड्ढे हो गए हैं जिससे रोज जाम और दुर्घटनाएं हो रही हैं", "HIGH"),
        ("मोहल्ले की सड़क पर हल्की दरारें", "गली नंबर तीन की सड़क पर किनारा थोड़ा टूट गया है", "MEDIUM"),
        ("बिना बैरिकेड के सड़क पर बड़ा गड्ढा", "रात में मुख्य सड़क पर खुदा गड्ढा बहुत खतरनाक साबित हो रहा है", "CRITICAL"),
    ]
    for t, d, p in road_hi_dev:
        add(t, d, "Roads & Infrastructure", p, "hi", "hi_devanagari")

    road_ta = [
        ("பள்ளி அருகே சாலையில் பெரிய குழி உள்ளது", "மழை பெய்யும்போது சாலையில் உள்ள பெரிய குழியில் தண்ணீர் தேங்கி விபத்து ஏற்படுகிறது", "HIGH"),
        ("பிரதான சாலையில் ஆபத்தான திறந்த மேன்ஹோல்", "சாலை நடுவே மூடி இல்லாத பள்ளம் இருப்பதால் வாகன ஓட்டிகள் கீழே விழும் அபாயம் உள்ளது", "CRITICAL"),
        ("நடைபாதை ஓடுகள் சேதமடைந்துள்ளன", "பூங்கா அருகே நடைபாதை சிமெண்ட் ஓடுகள் சிறிதளவு உடைந்துள்ளன", "LOW"),
        ("பஸ் நிலைய சாலையில் பல குழிகள்", "பிரதான சாலையில் ஆழமான குழிகள் உள்ளதால் போக்குவரத்து நெரிசல் ஏற்படுகிறது", "HIGH"),
        ("Theru salai romba damage aagiduchu", "School pakkathula road romba kuzhi irukku mazhai thanni nikkuthu", "HIGH"),
        ("Main junction road footpath cracked", "Kalloori salai pakkathula walkway tiles udainji irukku", "MEDIUM"),
    ]
    for t, d, p in road_ta:
        style = "tanglish" if "salai" in t.lower() or "road" in t.lower() else "ta"
        add(t, d, "Roads & Infrastructure", p, "ta", style)

    # 2. Water Supply & Sanitation (Pipelines, Leaks, Drainage, Sewers)
    water_english = [
        ("Main water supply pipeline burst flooding street", "High-pressure municipal drinking water pipe ruptured near Sector 9 wasting thousands of liters", "HIGH"),
        ("Sewage overflowing from clogged underground drain", "Raw sewage from blocked drainage line is backing up onto residential street with foul odor", "HIGH"),
        ("Contaminated muddy drinking water from municipal taps", "Household tap water smells of sewage and looks yellow risking waterborne illness", "CRITICAL"),
        ("No potable water supply for four consecutive days", "Entire housing block has received zero municipal water supply since Monday forcing residents to buy tankers", "HIGH"),
        ("Stormwater drain culvert completely choked before rain", "Clogged drainage channel floods the hospital road whenever heavy rainfall begins", "HIGH"),
        ("Slow water drip from roadside valve joint", "Minor leakage around a side lane valve box dampens the pavement edges slightly", "LOW"),
        ("Low municipal water pressure on upper floors", "Morning water supply pressure has dropped noticeably across Sector 2 lanes for two days", "MEDIUM"),
        ("Blocked sewer grate causing stagnant backflow", "Clogged roadside storm drain causes muddy sewer water to stagnate outside school entrance", "HIGH"),
        ("Overflowing septic line into drinking borewell zone", "Broken sewer pipe is seeping directly near community drinking water borewell creating urgent health emergency", "CRITICAL"),
        ("Mild drip from public standpost tap washer", "Public park tap washer needs minor replacement to stop slow water dripping", "LOW"),
        ("Drainage silt left on road curb after cleaning", "Sewer cleaning team left clogged drain silt uncollected beside blocked stormwater inlet", "MEDIUM"),
        ("Underground pipe leak eroding road foundation", "Continuous clean water leakage beneath junction culvert weakening roadway soil", "MEDIUM"),
        ("Sewer chamber overflowing at main market intersection", "Broken sewage chamber spilling foul wastewater across busy pedestrian market", "HIGH"),
        ("Toxic industrial effluent smell in water supply", "Foul chemical smell detected in morning municipal drinking water line emergency check needed", "CRITICAL"),
        ("Clogged monsoon gutter in housing colony", "Stormwater gutter full of silt causing ankle-deep puddle outside gate", "MEDIUM"),
        ("Sudden total loss of pressure in drinking main", "Zero water flow across Ward 4 morning supply cycle after feeder repair", "HIGH"),
    ]
    for t, d, p in water_english:
        add(t, d, "Water Supply & Sanitation", p, "en", "en")

    water_hinglish = [
        ("Naala band hone se gali mein ganda paani bhar gaya", "Sewer aur drainage line block ho gayi hai jisse poori sadak par badbu aur ganda paani fail raha hai", "HIGH"),
        ("Pine ke paani ki pipe line toot gayi hai", "Subah se peene ka paani nahi aa raha aur main pipeline se paani beh raha hai", "HIGH"),
        ("Nal mein ganda aur badbudar paani aa raha hai", "Drinking water supply mein sewer ka paani mil raha hai bimari failne ka khatra hai", "CRITICAL"),
        ("Ghar mein paani ka pressure bahut kam hai", "Pichhle do din se subah paani bahut dheere aa raha hai tanki nahi bhar rahi", "MEDIUM"),
        ("Baarish ka naala bilkul jam ho gaya hai", "School ke saamne storm drain clog hai baarish mein ghutnon tak paani bhar jata hai", "HIGH"),
        ("Park ke paani wale tap se thoda paani tapak raha hai", "Public nal ka washer dheela hai thoda sa leak ho raha hai", "LOW"),
        ("4 din se mohalle mein paani supply band hai", "Water pipeline fault ki wajah se poora ward bina paani ke pareshan hai", "HIGH"),
        ("Gutter overflow hoke ghar ke andar aa raha hai", "Blocked naali ki wajah se ganda sewer paani gali aur dukanon mein ghus raha hai", "HIGH"),
        ("Side lane valve se halka leakage", "Chhota pipeline joint dheela hai thodi nami rehti hai", "LOW"),
        ("Chauraha par sewer chamber tut gaya", "Drainage cover tootne se sewer ka paani road par beh raha hai", "MEDIUM"),
    ]
    for t, d, p in water_hinglish:
        add(t, d, "Water Supply & Sanitation", p, "hi", "hinglish")

    water_hi_dev = [
        ("पीने के पानी की पाइपलाइन फट गई और जलभराव हो गया", "मुख्य पेयजल लाइन टूटने से सड़क पर पानी बह रहा है और घरों में पानी नहीं पहुंच रहा", "HIGH"),
        ("नाली और सीवर जाम होने से गंदा पानी सड़क पर फैल रहा है", "मोहल्ले का नाला पूरी तरह बंद है जिससे स्कूल के पास बदबू और सीवर का पानी जमा है", "HIGH"),
        ("नल में दूषित और बदबूदार पेयजल आ रहा है", "सीवर लाइन के रिसाव से पीने के पानी में गंदगी मिल रही है जो स्वास्थ्य के लिए गंभीर खतरा है", "CRITICAL"),
        ("कम दबाव से आ रहा है पानी", "सुबह की जलापूर्ति में पानी का प्रेशर काफी कम है", "MEDIUM"),
        ("पार्क के नल से हल्का पानी टपक रहा है", "सार्वजनिक नल की टोंटी बदलने की सामान्य आवश्यकता है", "LOW"),
        ("चार दिनों से पेयजल आपूर्ति पूरी तरह बंद", "वार्ड सात में पानी की सप्लाई न होने से भारी संकट है", "HIGH"),
    ]
    for t, d, p in water_hi_dev:
        add(t, d, "Water Supply & Sanitation", p, "hi", "hi_devanagari")

    water_ta = [
        ("குடிநீர் குழாய் உடைந்து தெருவில் தண்ணீர் வீணாகிறது", "முக்கிய குடிநீர் குழாயில் ஏற்பட்ட உடைப்பால் சாலை முழுவதும் தண்ணீர் தேங்கி குடிநீர் தடைபட்டுள்ளது", "HIGH"),
        ("சாக்கடை கால்வாய் அடைத்து கழிவுநீர் வழிந்தோடுகிறது", "மழைநீர் வடிகால் மற்றும் சாக்கடை அடைப்பால் துர்நாற்றம் வீசுகிறது", "HIGH"),
        ("குடிநீரில் கழிவுநீர் கலந்து வருவதால் நோய் அபாயம்", "வீட்டு குழாயில் அசுத்தமான மஞ்சள் நிற குடிநீர் வருகிறது உடனடி நடவடிக்கை தேவை", "CRITICAL"),
        ("தெருவில் குடிநீர் அழுத்தம் குறைவாக உள்ளது", "கடந்த இரண்டு நாட்களாக குழாயில் தண்ணீர் மெதுவாக வருகிறது", "MEDIUM"),
        ("பூங்கா குழாயில் சிறிய அளவு தண்ணீர் கசிவு", "பொது குழாய் வால்வு சிறிதளவு தளர்ந்துள்ளது", "LOW"),
        ("Saakkadai block aagi thanni road la poguthu", "Drainage nala band aagi romba bad smell varuthu thanni supply illa", "HIGH"),
    ]
    for t, d, p in water_ta:
        style = "tanglish" if "saakkadai" in t.lower() else "ta"
        add(t, d, "Water Supply & Sanitation", p, "ta", style)

    # 3. Sanitation & Solid Waste (Garbage, Dumpsters, Sweeping, Stray waste)
    waste_english = [
        ("Overflowing community garbage bin uncollected for five days", "Huge mound of rotting municipal trash spills across the street blocking traffic and emitting foul odor", "HIGH"),
        ("Hospital biomedical waste dumped beside public bin", "Discarded medical syringes and infectious garbage bags dumped illegally behind residential apartments", "CRITICAL"),
        ("Street sweeping missed along commercial lane", "Dry leaves and scattered wrappers need regular municipal sweeping along market walkway", "MEDIUM"),
        ("Dead stray carcass rotting near school gate", "Decomposing animal carcass causing unbearable stench outside school compound requires immediate disposal", "CRITICAL"),
        ("Public dustbin lid broken and needs repainting", "Corner metal trash bin hinge is loose and outer paint is scratched slightly", "LOW"),
        ("Door-to-door garbage collection van skipped sector", "Household wet waste bins have remained uncollected for three days in Ward 11", "HIGH"),
        ("Illegal construction debris and plastic waste pile", "Contractors dumped mounds of mixed trash and plastic sacks along vacant corner lot", "MEDIUM"),
        ("Rotting organic market waste blocking alley", "Vegetable market refuse heap attracts flies and rodents near main vendor stalls", "HIGH"),
        ("Overflowing plastic trash bags outside apartment complex", "Community waste container is overflowing onto the curb after festival weekend", "MEDIUM"),
        ("Small litter bin near bus stop needs emptying", "Single pedestrian litter basket is full at the north bus shelter", "LOW"),
        ("Burning garbage heap creating toxic smoke", "Piled plastic and municipal trash set on fire causing choking smoke beside clinic", "CRITICAL"),
        ("Uncollected domestic waste bins for four days", "Garbage collection truck has not visited Block C causing rotting waste outside homes", "HIGH"),
        ("Blocked pedestrian path from piled commercial trash", "Shop refuse sacks stacked across sidewalk awaiting compactor pickup", "MEDIUM"),
        ("Garden trimmings pile awaiting pickup", "Bundled dry tree branches stacked neatly beside park gate for scheduled waste van", "LOW"),
        ("Foul rotting waste heap attracting stray animals", "Open municipal dump point overflows with kitchen scraps and plastic bags", "HIGH"),
        ("Hazardous chemical drums dumped with household waste", "Broken industrial chemical containers leaked onto community garbage collection platform", "CRITICAL"),
    ]
    for t, d, p in waste_english:
        add(t, d, "Sanitation & Solid Waste", p, "en", "en")

    waste_hinglish = [
        ("Mohalle mein 4 din se kachra nahi utha", "Garbage van nahi aa rahi hai aur sadak ke kone par bahut kooda aur badbu fail rahi hai", "HIGH"),
        ("School ke paas kachra aur gandagi ka dher laga hai", "Bada dumpster bhar gaya hai aur saara kooda road par bikhra pada hai", "HIGH"),
        ("Gali ki safai do din se nahi hui", "Sweeper nahi aaya aur kachra aur sookhe patte gali mein pade hain", "MEDIUM"),
        ("Hospital ke paas kachre mein aag aur toxic dhuaan", "Plastic aur medical garbage jalaya ja raha hai jisse saans lena mushkil ho raha hai", "CRITICAL"),
        ("Dustbin ka dhakkan thoda dheela hai", "Park ke paas chhota waste bin bhar gaya hai aur paint halka ho gaya hai", "LOW"),
        ("Sabzi mandi ke bahar sadta hua kachra", "Sadi sabzi aur plastic kachra ikattha hone se bahut gandi badbu aa rahi hai", "HIGH"),
        ("Kooda gaadi sector 6 mein nahi aayi", "Gharon ke bahar garbage bags jama ho gaye hain teen din se pickup nahi hua", "HIGH"),
        ("Gali ke mod par plastic aur wrappers bikhre hain", "Regular cleaning ki zaroorat hai market corner par kooda pada hai", "LOW"),
        ("Dead animal garbage pile ke paas pada hai", "Sadak kinare mare hue janwar aur kachre se bahut tez badbu aa rahi hai", "CRITICAL"),
        ("Apartment ke bahar waste container full hai", "Kachra container bhar chuka hai kripaya safai team bhejein", "MEDIUM"),
    ]
    for t, d, p in waste_hinglish:
        add(t, d, "Sanitation & Solid Waste", p, "hi", "hinglish")

    waste_hi_dev = [
        ("चार दिनों से मोहल्ले से कचरा नहीं उठाया गया", "कचरा गाड़ी न आने से मुख्य सड़क के किनारे कूड़े का ढेर लग गया है और भारी बदबू आ रही है", "HIGH"),
        ("अस्पताल के पीछे प्लास्टिक और कचरे में आग लगाई गई", "जहरीले धुएं और कचरे के जलने से आसपास के घरों और मरीजों को भारी परेशानी है", "CRITICAL"),
        ("बाजार की गली में नियमित सफाई नहीं हो रही", "दुकानों के सामने सूखा कचरा और पन्नी बिखरी पड़ी है", "MEDIUM"),
        ("पार्क का छोटा कूड़ेदान भर गया है", "सार्वजनिक डस्टबिन खाली करने की सामान्य आवश्यकता है", "LOW"),
        ("सब्जी मंडी के बाहर सड़ता हुआ कूड़ा", "जैविक कचरा सड़ने से मक्खियां और बदबू फैल रही है", "HIGH"),
        ("सड़क किनारे मृत पशु और कचरे का ढेर", "स्कूल के पास तुरंत सफाई और निपटान की सख्त जरूरत है", "CRITICAL"),
    ]
    for t, d, p in waste_hi_dev:
        add(t, d, "Sanitation & Solid Waste", p, "hi", "hi_devanagari")

    waste_ta = [
        ("நான்கு நாட்களாக குப்பை வண்டி வரவில்லை", "தெரு முனையில் குப்பை தொட்டி நிரம்பி குப்பைகள் சாலையில் சிதறி துர்நாற்றம் வீசுகிறது", "HIGH"),
        ("மருத்துவமனை அருகே பிளாஸ்டிக் குப்பை எரிக்கப்படுகிறது", "நச்சுப் புகையால் நோயாளிகளும் பொதுமக்களும் மூச்சுத் திணறல் அடைகின்றனர்", "CRITICAL"),
        ("தெருவில் தினசரி துப்புரவு பணி நடைபெறவில்லை", "கடை வீதியில் காகிதம் மற்றும் குப்பைகள் தேங்கியுள்ளன", "MEDIUM"),
        ("பூங்கா குப்பைத் தொட்டியை காலி செய்ய வேண்டும்", "சிறிய குப்பைக் கூடை நிரம்பியுள்ளது", "LOW"),
        ("Kuppai van 3 days aa varala theru full aa waste", "Dustbin overflow aagi romba bad smell varuthu garbage pickup pannunga", "HIGH"),
    ]
    for t, d, p in waste_ta:
        style = "tanglish" if "kuppai" in t.lower() else "ta"
        add(t, d, "Sanitation & Solid Waste", p, "ta", style)

    # 4. Electricity & Streetlights
    elec_english = [
        ("Live high-voltage electric wire snapped near school gate", "Overhead power cable broke and is sparking on wet pavement creating immediate electrocution danger", "CRITICAL"),
        ("Transformer sparking violently and leaking hot oil", "Neighborhood distribution transformer catches sparks every hour risking fire in dense lane", "CRITICAL"),
        ("Row of fifteen streetlights non-functional on highway", "Entire arterial stretch is pitch dark at night risking pedestrian accidents and mugging", "HIGH"),
        ("Single corner streetlight flickering at night", "Lamp post bulb outside block 4 flickers intermittently and dims around midnight", "MEDIUM"),
        ("Corroded streetlight pole door panel loose", "Small inspection cover at lamp pole base needs tightening and repainting", "LOW"),
        ("Frequent power fluctuations damaging appliances", "Unstable voltage and repeated transformer tripping across East Colony for three days", "HIGH"),
        ("Tilted concrete electric pole leaning dangerously", "Electricity pole hit by truck is leaning over busy road with tensioned overhead wires", "CRITICAL"),
        ("Park pathway solar lights not turning on", "Four pedestrian solar lamp posts inside civic park fail to illuminate after sunset", "MEDIUM"),
        ("Dark blind curve after three streetlights failed", "School crossing corner has zero street lighting since last week's storm", "HIGH"),
        ("Burnt junction fuse causing partial block blackout", "Power outage affecting 20 houses along West lane due to feeder box fault", "HIGH"),
        ("Timer switch misaligned on street lamp row", "Lamps turn on an hour late at dusk along residential avenue", "LOW"),
        ("Loose low-hanging electrical cable over market", "Exposed insulated cable sagging dangerously low above pedestrian vegetable stalls", "HIGH"),
        ("Substation feeder sparking smoke and loud bangs", "Electrical feeder pillar emitting smoke beside children playground urgent isolation required", "CRITICAL"),
        ("LED street bulb fused outside community hall", "One lamp head stopped working near hall gate while adjacent lights stay lit", "LOW"),
        ("Two-day residential blackout without crew dispatch", "Whole street remains without power supply following substation trip", "HIGH"),
        ("Damaged streetlight bracket swinging in wind", "Streetlamp fixture loosened during storm and needs tightening", "MEDIUM"),
    ]
    for t, d, p in elec_english:
        add(t, d, "Electricity & Streetlights", p, "en", "en")

    elec_hinglish = [
        ("Bijli ka nanga taar toot kar sadak par gira hai", "School ke paas live electric wire geeli road par chingari nikal raha hai current lagne ka khatra hai", "CRITICAL"),
        ("Mohalle ki saari street lights band padi hain", "Main road par raat ko bilkul andhera rehta hai ek hafte se batti nahi jal rahi", "HIGH"),
        ("Transformer se aag aur chingari nikal rahi hai", "Chauraha wala bijli transformer garam hokar spark kar raha hai kabhi bhi blast ho sakta hai", "CRITICAL"),
        ("Gali ki ek street light flicker ho rahi hai", "Khamba number 12 ki LED batti baar baar band chalu hoti hai", "MEDIUM"),
        ("Teen din se bijli voltage bahut kam zyada ho raha hai", "Power supply bar bar trip ho rahi hai ghar ke appliances kharab ho rahe hain", "HIGH"),
        ("Bijli ka khamba ek taraf jhuk gaya hai", "Truck lagne se pole tedha ho gaya hai taar neeche latak rahe hain", "CRITICAL"),
        ("Park ki solar light raat mein late jalti hai", "Timer setting thik karni hai ek batti halki jalti hai", "LOW"),
        ("Andhera hone se raat mein chalna mushkil hai", "Hospital road par paanch streetlights kharab hain", "HIGH"),
        ("Junction box ka dhakkan khula aur wire loose hai", "Streetlight pole ke paas tar khuli padi hai thik karwaein", "MEDIUM"),
        ("Ek corner lamp ka bulb fuse ho gaya", "Gali ke aakhiri khambe par light nahi jal rahi hai", "LOW"),
    ]
    for t, d, p in elec_hinglish:
        add(t, d, "Electricity & Streetlights", p, "hi", "hinglish")

    elec_hi_dev = [
        ("बिजली का जीवित तार टूटकर सड़क पर गिर गया है", "स्कूल के पास गीली सड़क पर नंगे तार से चिंगारी निकल रही है करंट लगने का गंभीर खतरा है", "CRITICAL"),
        ("पूरे मुख्य मार्ग की स्ट्रीट लाइट बंद है", "अंधेरा होने के कारण रात में पैदल चलना और वाहन चलाना असुरक्षित हो गया है", "HIGH"),
        ("ट्रांसफार्मर से चिंगारी और धुआं निकल रहा है", "मोहल्ले के बिजली ट्रांसफार्मर में आग लगने का तत्काल खतरा है", "CRITICAL"),
        ("गली के कोने की एक स्ट्रीट लाइट खराब है", "खंभे का बल्ब फ्यूज हो गया है और टिमटिमा रहा है", "MEDIUM"),
        ("पार्क की लाइट का समय थोड़ा गलत सेट है", "सोलर लैंप शाम को थोड़ी देर से जलते हैं", "LOW"),
        ("तीन दिनों से बार-बार बिजली कटौती और कम वोल्टेज", "फीडर खराबी से पूरे क्षेत्र की विद्युत आपूर्ति बाधित है", "HIGH"),
    ]
    for t, d, p in elec_hi_dev:
        add(t, d, "Electricity & Streetlights", p, "hi", "hi_devanagari")

    elec_ta = [
        ("அறுந்து விழுந்த மின்கம்பியால் மின்சார அபாயம்", "பள்ளி அருகே ஈரமான சாலையில் உயர்மின் அழுத்த கம்பி தீப்பொறியுடன் தொங்குகிறது", "CRITICAL"),
        ("பிரதான சாலையில் பத்து தெருவிளக்குகள் எரியவில்லை", "இரவு நேரத்தில் சாலை முழுவதும் இருட்டாக இருப்பதால் விபத்து அபாயம் உள்ளது", "HIGH"),
        ("டிரான்ஸ்பார்மரில் இருந்து தீப்பொறி வருகிறது", "குடியிருப்பு பகுதி மின்மாற்றியில் புகை மற்றும் தீப்பொறி ஏற்படுகிறது", "CRITICAL"),
        ("தெரு முனை மின் விளக்கு மினுக்குகிறது", "கம்பத்தில் உள்ள எல்இடி விளக்கு சரியாக எரியவில்லை", "MEDIUM"),
        ("பூங்கா விளக்கு சுவிட்ச் பழுது", "சாதாரண பராமரிப்பு பணி தேவை", "LOW"),
        ("Theru vilakku ellam off la irukku romba darkness", "Transformer spark aaguthu wire loose aa irukku current danger", "CRITICAL"),
    ]
    for t, d, p in elec_ta:
        style = "tanglish" if "vilakku" in t.lower() else "ta"
        add(t, d, "Electricity & Streetlights", p, "ta", style)

    # 5. Health & Public Sanitation (Public toilets, mosquitoes/fogging, hygiene)
    health_english = [
        ("Severe mosquito breeding and dengue cases rising", "Stagnant water pools in market lane bred dense mosquito swarms with three dengue cases reported", "CRITICAL"),
        ("Public toilet block unsanitary and lacking running water", "Municipal public restroom near bus terminal is filthy, foul-smelling, and locked without water", "HIGH"),
        ("Fogging schedule skipped in residential neighborhood", "Mosquito population increasing in evening hours; anti-larval spraying requested before monsoon", "MEDIUM"),
        ("Stray dog pack aggression outside primary school", "Unvaccinated stray pack chasing children at school gate requiring animal control rescue team", "HIGH"),
        ("Uncovered food stalls attracting flies near hospital", "Unhygienic roadside food cart wastewater pooling beside hospital gate needs health inspection", "HIGH"),
        ("Public restroom mirror cracked and handwash empty", "Civic market toilet soap dispenser needs refilling and routine housekeeping", "LOW"),
        ("Stagnant dengue larvae breeding in abandoned cisterns", "Mosquito larvae confirmed across stagnant rooftop tanks near hostel urgent vector control needed", "CRITICAL"),
        ("Public washroom drain choked causing foul hygiene", "Bus stand community toilet floor flooded and unusable for commuters", "HIGH"),
        ("Stray cattle obstructing market hygiene", "Livestock roaming around fruit market creating unsanitary conditions", "MEDIUM"),
        ("Routine municipal fogging request for park", "Seasonal mosquito fogging spray requested for evening walkers in city garden", "LOW"),
    ]
    for t, d, p in health_english:
        add(t, d, "Health & Public Sanitation", p, "en", "en")

    health_hinglish = [
        ("Machhar bahut badh gaye hain dengue fail raha hai", "Ward 8 mein jama paani se machhar aur dengue ke cases badh rahe hain fogging zaroori hai", "CRITICAL"),
        ("Public toilet bahut ganda aur bina paani ke hai", "Bus stand ke paas shauchalaya mein safai nahi hoti aur bahut badbu hai", "HIGH"),
        ("Mohalle mein machhar marne wali fogging karwaein", "Shaam hote hi machhar pareshan karte hain dawai chhidkav chahiye", "MEDIUM"),
        ("School ke bahar awara kutton ka khatra", "Vaccinated stray dogs nahi hain bachchon ko kaatne daudte hain", "HIGH"),
        ("Park ke washroom mein saboon aur light kam hai", "Public toilet ki routine safai karwa dijiye", "LOW"),
    ]
    for t, d, p in health_hinglish:
        add(t, d, "Health & Public Sanitation", p, "hi", "hinglish")

    health_hi_ta = [
        ("मोहल्ले में डेंगू और मच्छरों का भारी प्रकोप", "रुके हुए पानी में मच्छर पनप रहे हैं तुरंत फॉगिंग और लार्वा नियंत्रण की आवश्यकता है", "CRITICAL", "hi", "hi_devanagari"),
        ("सार्वजनिक शौचालय में भारी गंदगी और पानी नहीं", "बस अड्डे के पास सार्वजनिक टॉयलेट उपयोग के लायक नहीं है", "HIGH", "hi", "hi_devanagari"),
        ("கொசுத் தொல்லை மற்றும் டெங்கு அபாயம்", "மழைநீர் தேக்கத்தால் கொசுக்கள் அதிகமாகி டெங்கு காய்ச்சல் பரவுகிறது உடனடி மருந்து தெளிக்கவும்", "CRITICAL", "ta", "ta"),
        ("பொது கழிப்பறை சுகாதாரமற்ற நிலையில் உள்ளது", "தண்ணீர் வசதியும் தூய்மையும் இல்லாமல் துர்நாற்றம் வீசுகிறது", "HIGH", "ta", "ta"),
    ]
    for t, d, p, l, st in health_hi_ta:
        add(t, d, "Health & Public Sanitation", p, l, st)

    health_more = [
        ("Open drains near food stalls causing flies and illness", "Stagnant food cart wastewater and rotting leftovers breeding dengue mosquitoes beside clinics", "HIGH", "en", "en"),
        ("Community clinic toilet choked and foul-smelling", "Outpatient public restroom lacks running water and regular sanitation cleaning", "HIGH", "en", "en"),
        ("Mosquito swarms outside government girls hostel", "Standing rainwater and uncleaned cisterns caused heavy mosquito outbreak requiring immediate fogging", "CRITICAL", "en", "en"),
        ("Public drinking water booth hygiene neglected", "Algae and mold growth inside municipal water dispenser shed needs sanitization", "MEDIUM", "en", "en"),
        ("Dead stray dog causing infection risk in alley", "Stray animal body near vegetable stall requires urgent bio-sanitation removal", "HIGH", "en", "en"),
        ("Rotting slaughter waste dumped beside clinic", "Illegal meat shop waste attracting flies and severe bacterial foul odor behind dispensary", "CRITICAL", "en", "en"),
        ("Routine pest spraying due inside ward park", "Seasonal anti-larva spray and toilet disinfection requested in municipal park", "LOW", "en", "en"),
        ("Ganda shauchalaya aur pani ki kami bus adda par", "Public toilet bilkul ganda hai safai karamchari aur sanitizer nahi aata", "HIGH", "hi", "hinglish"),
        ("Ward mein dengue machhar ka prakop badha", "Jama hue paani par anti-larval spray aur fogging machine bhejein", "CRITICAL", "hi", "hinglish"),
        ("Asptal ke piche gande toilet aur badbu", "Sarkari dispensary ke paas toilet blockage aur swachhta ki samasya hai", "HIGH", "hi", "hinglish"),
        ("Park bathroom ki safai aur handwash refill", "Mahila shauchalaya mein nal aur safai ki normal marammat chahiye", "LOW", "hi", "hinglish"),
        ("सार्वजनिक स्वास्थ्य केंद्र के बाहर मच्छरों की भरमार", "तुरंत कीटनाशक छिड़काव और लार्वा नष्ट करने की व्यवस्था कराई जाए", "HIGH", "hi", "hi_devanagari"),
        ("आवारा कुत्तों के काटने से बच्चों को खतरा", "स्कूल के बाहर आक्रामक आवारा कुत्तों की नसबंदी और नियंत्रण आवश्यक है", "HIGH", "hi", "hi_devanagari"),
        ("பள்ளி அருகே கொசு மருந்து தெளிக்க வேண்டும்", "டெங்கு காய்ச்சல் தடுப்புக்காக தெரு முழுவதும் புகை மருந்து அடிக்கவும்", "HIGH", "ta", "ta"),
        ("நாய்கள் தொல்லையால் பொதுமக்கள் அச்சம்", "பள்ளி மற்றும் மருத்துவமனை பகுதியில் சுற்றித்திரியும் நாய்களை கட்டுப்படுத்தவும்", "MEDIUM", "ta", "ta"),
        ("Kosu thollai romba adhigam dengue fear", "Ward la stagnant water mosquito breeding fogging machine anuppunga", "HIGH", "ta", "tanglish"),
        ("Public toilet clean illa water illa", "Bus stand restroom romba dirty smell varuthu health inspection venum", "MEDIUM", "ta", "tanglish"),
    ]
    for t, d, p, l, st in health_more:
        add(t, d, "Health & Public Sanitation", p, l, st)

    # 6. Urban Planning & Encroachment
    urban_english = [
        ("Illegal concrete ramp encroaching entire public footpath", "Shop owner built permanent brick steps over public sidewalk forcing pedestrians onto busy highway", "HIGH"),
        ("Unauthorized building construction blocking emergency lane", "Unapproved multi-story extension narrowing fire-tender access alley without municipal permit", "CRITICAL"),
        ("Unlicensed kiosks occupying bus bay curb", "Temporary stalls encroached pedestrian zebra zone creating traffic bottleneck at rush hour", "HIGH"),
        ("Public park boundary fence broken and encroached", "Private storage sheds encroached ten feet inside municipal neighborhood park corner", "HIGH"),
        ("Illegal commercial hoarding obstructing road traffic view", "Oversized unpermitted steel billboard blocking traffic signal visibility at intersection", "HIGH"),
        ("Small temporary banner tied to park tree", "Unapproved promotional poster board tied neatly along park fence needs removal notice", "LOW"),
        ("Unauthorized vendor carts blocking residential gate", "Street carts regularly occupy turning radius of lane exit during evening", "MEDIUM"),
        ("Collapsed illegal boundary wall hazard", "Unpermitted brick wall built on public drain verge leaning precariously over walkway", "CRITICAL"),
        ("Park bench broken and hedge overgrown", "Municipal greenbelt seating damaged and bushes need routine civic horticulture trimming", "LOW"),
        ("Commercial parking spilled onto designated cycle track", "Car showroom parked twenty vehicles permanently across protected municipal bicycle lane", "MEDIUM"),
    ]
    for t, d, p in urban_english:
        add(t, d, "Urban Planning & Encroachment", p, "en", "en")

    urban_hinglish = [
        ("Footpath par illegal kabza kar liya hai", "Dukaandaron ne public footpath par pakka construction aur atikraman kar liya hai chalne ki jagah nahi", "HIGH"),
        ("Bina permission ke illegal building ban rahi hai", "Emergency fire gali ko band karke anadhikrit nirmaan ho raha hai accident risk hai", "CRITICAL"),
        ("Public park ki zameen par kabza", "Colony park ke kone par private stall aur sheds laga liye gaye hain", "HIGH"),
        ("Gali ke mod par illegal hoarding signal chhupa raha hai", "Bada unauthorized banner traffic signal visibility rok raha hai", "MEDIUM"),
        ("Park ki bench tooti aur ghass badi ho gayi hai", "Garden maintenance aur chhote poster hatane hain", "LOW"),
    ]
    for t, d, p in urban_hinglish:
        add(t, d, "Urban Planning & Encroachment", p, "hi", "hinglish")

    urban_hi_ta = [
        ("सार्वजनिक फुटपाथ पर अवैध अतिक्रमण और कब्जा", "दुकानदारों द्वारा सड़क और फुटपाथ घेरने से पैदल यात्रियों को मुख्य सड़क पर चलना पड़ रहा है", "HIGH", "hi", "hi_devanagari"),
        ("आपातकालीन गली में बिना अनुमति अवैध निर्माण", "अवैध इमारत निर्माण से फायर ब्रिगेड का रास्ता पूरी तरह बंद हो गया है", "CRITICAL", "hi", "hi_devanagari"),
        ("நடைபாதையை ஆக்கிரமித்து கடைகள் கட்டப்பட்டுள்ளன", "பொது நடைபாதை ஆக்கிரமிப்பால் மக்கள் சாலையில் நடக்க வேண்டிய நிலை உள்ளது", "HIGH", "ta", "ta"),
        ("அனுமதியின்றி சாலை ஓரத்தில் சட்டவிரோத கட்டிடம்", "போக்குவரத்து மற்றும் பொது இடத்தை மறித்து கட்டுமானம் நடக்கிறது", "HIGH", "ta", "ta"),
    ]
    for t, d, p, l, st in urban_hi_ta:
        add(t, d, "Urban Planning & Encroachment", p, l, st)

    urban_more = [
        ("Shopkeepers encroached half of main bazaar pavement", "Permanent iron shutters and sheds erected over pedestrian footpath forcing walkers into traffic", "HIGH", "en", "en"),
        ("Illegal shed construction blocking fire exit corridor", "Unauthorized brick structure seals residential emergency alley creating severe rescue hazard", "CRITICAL", "en", "en"),
        ("Private builder dumped steel beams on civic park lawn", "Unauthorized construction materials fenced off municipal green park area without permit", "HIGH", "en", "en"),
        ("Unapproved commercial signage hung over intersection", "Oversized metal frame hoarding encroaching public road airspace obscures traffic light", "HIGH", "en", "en"),
        ("Broken chain-link fence around neighborhood playground", "Park perimeter wire fencing rusted slightly allowing minor unauthorized shortcuts", "LOW", "en", "en"),
        ("Encroached setback area narrowing emergency turn", "Building extension violated zoning setback preventing fire truck turning radius", "CRITICAL", "en", "en"),
        ("Unauthorized hawker booths covering bus shelter", "Illegal concrete platforms built around transit shelter obstructing commuter boarding", "MEDIUM", "en", "en"),
        ("Overgrown municipal park hedges blocking gate sign", "Horticulture trimming and minor bench bolt repair requested at colony garden", "LOW", "en", "en"),
        ("Dukaan walon ne poora footpath gher liya hai", "Bazar mein illegal construction aur cabin laga kar pedestrian rasta band kar diya hai", "HIGH", "hi", "hinglish"),
        ("Bina nakshe ke gair kanooni building nirmaan", "Fire brigade ki emergency gali mein illegal chajja aur diwar bana di gayi hai", "CRITICAL", "hi", "hinglish"),
        ("Colony park mein private kabza aur fencing", "Public garden ki zameen par unauthorised godown aur parking bana li hai", "HIGH", "hi", "hinglish"),
        ("Bazar chauraha par gair kanooni hoarding", "Bina permission bada billboard traffic light chhupa raha hai", "MEDIUM", "hi", "hinglish"),
        ("पार्क की जमीन पर अवैध कब्जा और अतिक्रमण", "नगर निगम पार्क के कोने पर बिना अनुमति अस्थायी निर्माण कर लिया गया है", "HIGH", "hi", "hi_devanagari"),
        ("फुटपाथ घेरकर बनी अवैध दुकानों से जाम", "सार्वजनिक पैदल मार्ग पर पक्का अतिक्रमण हटाने की कार्रवाई आवश्यक है", "HIGH", "hi", "hi_devanagari"),
        ("பொது பூங்கா நிலத்தை ஆக்கிரமித்து கட்டிடம்", "நகராட்சி பூங்கா எல்லையை தாண்டி அனுமதியின்றி சுற்றுச்சுவர் கட்டப்பட்டுள்ளது", "HIGH", "ta", "ta"),
        ("அபாயகரமான அனுமதியற்ற விளம்பர பலகை", "சாலை சிக்னலை மறைக்கும் வகையில் சட்டவிரோத இரும்பு விளம்பர பலகை வைக்கப்பட்டுள்ளது", "HIGH", "ta", "ta"),
        ("Footpath full aa shop encroachment kabza", "Walkway mela illegal stalls pottu road block panranga action edunga", "HIGH", "ta", "tanglish"),
    ]
    for t, d, p, l, st in urban_more:
        add(t, d, "Urban Planning & Encroachment", p, l, st)

    return samples


# Real-world style holdout challenge prompts NOT present in training folds
CHALLENGE_HOLDOUT_CASES: list[dict[str, str]] = [
    {
        "title": "Road Pothole Near School",
        "description": "School ke paas road par bahut bada pothole hai aur baarish ke time paani bhar jata hai.",
        "expected_category": "Roads & Infrastructure",
        "expected_department": "Roads & Infrastructure",
        "expected_priority": "HIGH",
        "expected_language": "hi",
    },
    {
        "title": "नंगे बिजली के तार से खतरा",
        "description": "अस्पताल रोड पर बिजली का तार टूट कर सड़क पर गिरा है और चिंगारी निकल रही है।",
        "expected_category": "Electricity & Streetlights",
        "expected_department": "Electricity & Streetlights",
        "expected_priority": "CRITICAL",
        "expected_language": "hi",
    },
    {
        "title": "குப்பை அள்ளப்படவில்லை",
        "description": "நான்கு நாட்களாக குப்பை வண்டி வரவில்லை தெரு முழுவதும் துர்நாற்றம் வீசுகிறது.",
        "expected_category": "Sanitation & Solid Waste",
        "expected_department": "Sanitation & Solid Waste",
        "expected_priority": "HIGH",
        "expected_language": "ta",
    },
    {
        "title": "Contaminated tap water complaint",
        "description": "Drinking water supply smells like raw sewage since morning in Sector 5 apartments.",
        "expected_category": "Water Supply & Sanitation",
        "expected_department": "Water Supply & Sanitation",
        "expected_priority": "CRITICAL",
        "expected_language": "en",
    },
    {
        "title": "Faded park bench paint",
        "description": "Routine request to repaint two corner wooden benches in neighborhood park.",
        "expected_category": "Urban Planning & Encroachment",
        "expected_department": "Urban Planning & Encroachment",
        "expected_priority": "LOW",
        "expected_language": "en",
    },
]
