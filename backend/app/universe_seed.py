"""The fixed galaxies, their constellations, and an optional curated starter registry.

Galaxies and constellations are product decisions, not generated (spec section 3). The starter registry is a small
set of reviewer-curated concepts for Class 8 Science and Maths, so the content pipeline has canonical stars to match
against from the first book. Every curated concept carries a reviewer note, as the quality gate asks.

    python -m app.universe_seed            galaxies and constellations only (also run on every startup)
    python -m app.universe_seed --starter  plus the starter registry, approved and published as one version
"""
import sys
from sqlalchemy.orm import Session

# key, name, colour, order. zPROx red is reserved for You are here and goals, so no galaxy uses it.
DOMAINS = [
    ("maths", "Maths", "#4C8DF6", 1),
    ("science", "Science", "#2FBF8F", 2),
    ("languages", "Languages", "#F2B33D", 3),
    ("social", "Social Science", "#B98BFF", 4),
    ("computers", "Computers", "#35C4E0", 5),
    ("arts", "Arts", "#FF8FB1", 6),
    ("life", "Life and Work", "#F5D08A", 7),
]

# Design anchors in world units. School galaxies on an inner ring; Life and Work on the outer ring so the map keeps
# growing past school.
ANCHORS = {
    "maths": (-820, -300), "science": (0, -860), "languages": (820, -300),
    "social": (640, 620), "computers": (-640, 620), "arts": (0, 980), "life": (-1380, -960),
}
AREA_RING = 210      # constellations sit on this circle around their galaxy anchor
AREA_RADIUS = 120    # stars stay inside this circle around their constellation centre

# domain key -> [(area key, name, hint words)]
AREAS = {
    "maths": [
        ("number", "Number system", ["number", "integer", "fraction", "decimal", "rational", "prime", "factor", "multiple", "exponent", "power", "square root", "cube"]),
        ("algebra", "Algebra", ["algebra", "expression", "equation", "variable", "identity", "polynomial", "linear"]),
        ("geometry", "Geometry", ["triangle", "angle", "line", "quadrilateral", "circle", "polygon", "congruen", "similar", "pythagoras", "construction", "parallel"]),
        ("mensuration", "Mensuration", ["area", "perimeter", "volume", "surface", "mensuration", "cylinder", "cube", "cuboid"]),
        ("ratio", "Ratio and proportion", ["ratio", "proportion", "percent", "profit", "loss", "interest", "discount", "rate"]),
        ("statistics", "Statistics and probability", ["data", "mean", "median", "mode", "graph", "probability", "chance", "statistic"]),
    ],
    "science": [
        ("physics", "Physics", ["light", "reflection", "refraction", "sound", "force", "motion", "pressure", "friction", "energy", "electric", "magnet", "heat", "speed", "wave"]),
        ("chemistry", "Chemistry", ["matter", "atom", "element", "compound", "mixture", "acid", "base", "metal", "reaction", "chemical", "molecule", "combustion", "polymer"]),
        ("biology", "Biology", ["plant", "cell", "photosynthesis", "chlorophyll", "transpiration", "animal", "micro", "organism", "tissue", "reproduction", "respiration", "leaf", "root", "body", "disease"]),
        ("earth", "Earth and space", ["earth", "star", "planet", "solar", "moon", "universe", "weather", "climate", "soil", "rock"]),
        ("environment", "Environment and health", ["pollution", "environment", "conservation", "health", "hygiene", "water", "forest", "ecosystem"]),
    ],
    "languages": [
        ("grammar", "Grammar", ["noun", "verb", "tense", "grammar", "clause", "sentence"]),
        ("reading", "Reading", ["comprehension", "reading"]),
        ("writing", "Writing", ["essay", "letter", "writing", "paragraph"]),
        ("literature", "Literature", ["poem", "story", "prose", "drama", "literature"]),
    ],
    "social": [
        ("history", "History", ["history", "empire", "dynasty", "revolution", "freedom", "colonial"]),
        ("geography", "Geography", ["map", "river", "resource", "agriculture", "population", "landform"]),
        ("civics", "Civics", ["constitution", "government", "right", "democracy", "parliament", "law"]),
        ("economics", "Economics", ["economy", "money", "market", "trade", "bank", "tax"]),
    ],
    "computers": [
        ("programming", "Programming", ["program", "algorithm", "code", "loop", "function"]),
        ("data", "Data and AI", ["data", "database", "artificial", "machine learning"]),
        ("networks", "Networks and internet", ["internet", "network", "web", "email"]),
        ("digital", "Digital literacy", ["safety", "password", "digital", "computer"]),
    ],
    "arts": [
        ("visual", "Visual arts", ["drawing", "painting", "colour"]),
        ("music", "Music", ["music", "rhythm", "song"]),
        ("design", "Design", ["design", "craft"]),
    ],
    "life": [
        ("communication", "Communication", ["speaking", "presentation", "feedback", "meeting", "negotiation"]),
        ("money", "Money", ["budget", "saving", "investing", "money"]),
        ("work", "Work skills", ["team", "lead", "project", "client", "time management"]),
        ("thinking", "Thinking skills", ["critical", "problem solving", "decision", "creativity"]),
        ("wellbeing", "Health and wellbeing", ["sleep", "exercise", "nutrition", "stress"]),
    ],
}

# Subject names on books -> galaxy.
SUBJECT_DOMAIN = {
    "maths": "maths", "mathematics": "maths", "math": "maths", "science": "science", "physics": "science",
    "chemistry": "science", "biology": "science", "english": "languages", "tamil": "languages", "hindi": "languages",
    "kannada": "languages", "language": "languages", "social science": "social", "social": "social", "history": "social",
    "geography": "social", "civics": "social", "economics": "social", "computer": "computers", "computer science": "computers",
    "arts": "arts", "art": "arts", "music": "arts",
}

NOTE = "Starter registry, Class 8. Curated by EduVerse; reviewers may edit, merge or retire."

# (name, area key, tier, summary, aliases)
STARTER = [
    # Science: biology
    ("Cell", "biology", "major", "The smallest unit of life; every living thing is made of cells.", ["cells"]),
    ("Photosynthesis", "biology", "major", "How green plants make their own food from sunlight, water and carbon dioxide.", []),
    ("Chlorophyll", "biology", "sub", "The green pigment in leaves that captures sunlight for photosynthesis.", []),
    ("Transpiration", "biology", "sub", "Loss of water as vapour from the leaves of a plant.", []),
    ("Parts of a plant", "biology", "major", "Root, stem, leaf, flower and fruit, and what each one does.", ["plant parts"]),
    ("Respiration", "biology", "major", "How living things release energy from food.", ["cellular respiration"]),
    ("Microorganisms", "biology", "major", "Living things too small to see without a microscope.", ["microbes"]),
    ("Reproduction in plants", "biology", "sub", "How plants make new plants, from seeds or from parts.", []),
    # Science: physics
    ("Light", "physics", "major", "A form of energy that lets us see; it travels in straight lines.", []),
    ("Reflection of light", "physics", "major", "Light bouncing back from a surface such as a mirror.", ["reflection"]),
    ("Laws of reflection", "physics", "sub", "The angle of incidence equals the angle of reflection, and both rays lie in one plane with the normal.", []),
    ("Refraction", "physics", "major", "Light bending as it passes from one material into another.", ["refraction of light"]),
    ("Sources of light", "physics", "sub", "Objects that give out their own light, natural or man-made.", ["luminous objects"]),
    ("Force", "physics", "major", "A push or a pull that can change the motion or shape of an object.", []),
    ("Friction", "physics", "sub", "The force that opposes motion between two surfaces in contact.", []),
    ("Pressure", "physics", "sub", "Force acting on a unit area.", []),
    ("Energy", "physics", "major", "The ability to do work; it changes form but is never lost.", []),
    ("Energy transfer", "physics", "sub", "Energy moving from one object or form to another.", []),
    ("Electric current", "physics", "major", "The flow of electric charge through a conductor.", ["electricity"]),
    ("Magnetism", "physics", "sub", "The force by which magnets attract or repel.", ["magnets"]),
    ("Sound", "physics", "major", "Energy carried by vibrations through a medium.", []),
    ("Speed", "physics", "sub", "Distance travelled in unit time.", []),
    # Science: chemistry
    ("Matter", "chemistry", "major", "Anything that has mass and takes up space.", []),
    ("Atoms and molecules", "chemistry", "major", "The tiny particles that all matter is made of.", ["atom", "molecule"]),
    ("Elements and compounds", "chemistry", "major", "Pure substances made of one kind of atom, or of atoms joined in fixed ratios.", ["element", "compound"]),
    ("Chemical reactions", "chemistry", "major", "Changes in which new substances form.", ["chemical change"]),
    ("Acids and bases", "chemistry", "sub", "Sour and bitter substances, and how they neutralise each other.", ["acid", "base"]),
    ("Combustion", "chemistry", "sub", "Burning: a substance reacting with oxygen to give heat and light.", []),
    # Science: environment
    ("Pollution", "environment", "sub", "Harmful substances added to air, water or soil.", []),
    # Maths
    ("Rational numbers", "number", "major", "Numbers that can be written as one integer over another.", []),
    ("Exponents and powers", "number", "major", "Repeated multiplication written in short form.", ["exponents", "powers"]),
    ("Squares and square roots", "number", "sub", "A number times itself, and the number that was multiplied.", ["square root", "square of a number"]),
    ("Algebraic expressions", "algebra", "major", "Expressions built from variables, numbers and operations.", []),
    ("Linear equations", "algebra", "major", "Equations whose variables have power one.", ["linear equation in one variable"]),
    ("Algebraic identities", "algebra", "sub", "Equalities true for every value of the variables, such as (a+b)^2.", ["identities"]),
    ("Triangles", "geometry", "major", "Three-sided figures and their properties.", ["triangle"]),
    ("Right-angled triangle", "geometry", "sub", "A triangle with one angle of 90 degrees.", ["right triangle"]),
    ("Pythagoras theorem", "geometry", "major", "In a right-angled triangle, the square on the hypotenuse equals the sum of the squares on the other two sides.", ["pythagorean theorem"]),
    ("Quadrilaterals", "geometry", "sub", "Four-sided figures: parallelogram, rectangle, rhombus, square, trapezium.", []),
    ("Area and perimeter", "mensuration", "major", "How much surface a shape covers and the length around it.", ["area", "perimeter"]),
    ("Volume and surface area", "mensuration", "sub", "The space a solid fills and the total area of its faces.", []),
    ("Ratios", "ratio", "major", "Comparing two quantities by division.", ["ratio", "ratio and proportion"]),
    ("Percentage", "ratio", "sub", "A ratio out of one hundred.", ["percent"]),
    ("Data handling", "statistics", "major", "Collecting, organising and showing data.", ["statistics"]),
    ("Probability", "statistics", "sub", "How likely an event is, as a number from 0 to 1.", ["chance"]),
    # Languages
    ("Parts of speech", "grammar", "major", "Nouns, verbs, adjectives and the other kinds of words, and the job each does.", []),
    ("Tenses", "grammar", "major", "How a verb shows when something happens: past, present or future.", ["tense"]),
    ("Active and passive voice", "grammar", "sub", "Who does the action, and how the sentence turns when the action comes first.", []),
    ("Direct and indirect speech", "grammar", "sub", "Reporting what someone said, word for word or in your own words.", ["reported speech"]),
    ("Reading comprehension", "reading", "major", "Understanding a passage and answering questions from it.", []),
    ("Letter writing", "writing", "major", "Formal and informal letters, their parts and tone.", []),
    ("Essay writing", "writing", "sub", "Planning and writing a clear essay with an opening, body and close.", []),
    ("Poetry", "literature", "sub", "Reading poems: rhyme, rhythm and imagery.", ["poem"]),
    # Social Science
    ("Indian freedom struggle", "history", "major", "How India won independence, from early revolts to 1947.", ["freedom movement"]),
    ("Advent of the Europeans", "history", "sub", "How European traders arrived in India and came to rule.", []),
    ("Rocks and soil", "geography", "major", "How rocks form and break down into soil.", ["rocks", "soil"]),
    ("Weather and climate", "geography", "major", "Day to day weather and the long term climate of a place.", ["climate"]),
    ("Indian Constitution", "civics", "major", "The supreme law of India and the values it is built on.", ["constitution"]),
    ("Fundamental rights", "civics", "sub", "The basic rights the Constitution gives every citizen.", []),
    ("Money and banking", "economics", "major", "What money is, and how banks keep and lend it.", ["banking"]),
    ("Taxation", "economics", "sub", "How the government raises money to run the country.", ["taxes"]),
    # Computers
    ("Algorithms", "programming", "major", "Step by step instructions to solve a problem.", ["algorithm"]),
    ("Flowcharts", "programming", "sub", "Drawing an algorithm as boxes and arrows.", ["flowchart"]),
    ("Programming basics", "programming", "major", "Variables, loops and decisions in a computer program.", ["programming"]),
    ("Spreadsheets", "data", "sub", "Rows, columns and formulas for working with data.", ["spreadsheet"]),
    ("Internet safety", "networks", "major", "Staying safe online: passwords, privacy and scams.", ["online safety"]),
    # Arts
    ("Colour theory", "visual", "sub", "How colours mix and work together.", []),
    ("Rhythm", "music", "sub", "The beat and pattern of sounds in music.", []),
    # Life and Work
    ("Public speaking", "communication", "major", "Speaking clearly and confidently in front of others.", ["presentation"]),
    ("Giving feedback", "communication", "sub", "Telling someone how they did, kindly and usefully.", ["feedback"]),
    ("Budgeting", "money", "major", "Planning how to spend and save the money you have.", ["budget"]),
    ("Saving", "money", "sub", "Putting money aside for later.", ["savings"]),
    ("Critical thinking", "thinking", "major", "Questioning claims and weighing evidence before deciding.", []),
    ("Problem solving", "thinking", "major", "Breaking a problem down and finding a way through it.", []),
    ("Time management", "work", "sub", "Planning your time so the important things get done.", []),
    ("Teamwork", "work", "sub", "Working well with others toward one goal.", []),
]

# (src, dst, type, weight, reason)
STARTER_EDGES = [
    ("Cell", "Photosynthesis", "prereq", 0.7, "Photosynthesis happens inside leaf cells"),
    ("Chlorophyll", "Photosynthesis", "part_of", 0.8, "The pigment that captures light for it"),
    ("Parts of a plant", "Photosynthesis", "prereq", 0.6, "Leaves, roots and stems carry out the process"),
    ("Parts of a plant", "Transpiration", "prereq", 0.6, "Water leaves through the leaves"),
    ("Photosynthesis", "Respiration", "related", 0.7, "Opposite processes: one stores energy, one releases it"),
    ("Cell", "Microorganisms", "prereq", 0.6, "Most microbes are a single cell"),
    ("Parts of a plant", "Reproduction in plants", "prereq", 0.5, "Flowers and seeds are plant parts"),
    ("Light", "Sources of light", "part_of", 0.7, "Where light comes from"),
    ("Light", "Reflection of light", "prereq", 0.8, "Reflection is light bouncing back"),
    ("Laws of reflection", "Reflection of light", "part_of", 0.8, "The rules reflection follows"),
    ("Reflection of light", "Refraction", "builds_on", 0.7, "From light bouncing to light bending"),
    ("Light", "Photosynthesis", "applies_in", 0.7, "Plants use light energy to make food"),
    ("Energy", "Energy transfer", "part_of", 0.7, "Energy changing form or place"),
    ("Light", "Energy", "related", 0.5, "Light is a form of energy"),
    ("Force", "Friction", "part_of", 0.7, "Friction is a force"),
    ("Force", "Pressure", "prereq", 0.8, "Pressure is force on an area"),
    ("Area and perimeter", "Pressure", "applies_in", 0.7, "Pressure divides force by area"),
    ("Speed", "Force", "related", 0.4, "Forces change speed"),
    ("Ratios", "Speed", "applies_in", 0.7, "Speed is a ratio of distance to time"),
    ("Energy", "Electric current", "related", 0.5, "Current carries electrical energy"),
    ("Electric current", "Magnetism", "related", 0.6, "A current makes a magnetic field"),
    ("Energy", "Sound", "related", 0.5, "Sound carries energy"),
    ("Matter", "Atoms and molecules", "prereq", 0.8, "Matter is made of particles"),
    ("Atoms and molecules", "Elements and compounds", "prereq", 0.8, "Elements and compounds are kinds of particles"),
    ("Elements and compounds", "Chemical reactions", "prereq", 0.8, "Reactions rearrange atoms into new compounds"),
    ("Ratios", "Chemical reactions", "applies_in", 0.8, "Atoms combine in fixed ratios"),
    ("Chemical reactions", "Combustion", "part_of", 0.7, "Burning is a reaction"),
    ("Chemical reactions", "Acids and bases", "prereq", 0.6, "Neutralisation is a reaction"),
    ("Combustion", "Pollution", "applies_in", 0.6, "Burning fuel pollutes the air"),
    ("Chemical reactions", "Photosynthesis", "applies_in", 0.6, "Photosynthesis is a chemical reaction"),
    ("Rational numbers", "Exponents and powers", "prereq", 0.6, "Powers of rational numbers"),
    ("Exponents and powers", "Squares and square roots", "prereq", 0.7, "A square is a power of two"),
    ("Rational numbers", "Algebraic expressions", "prereq", 0.6, "Expressions use numbers and operations"),
    ("Algebraic expressions", "Linear equations", "prereq", 0.8, "An equation sets two expressions equal"),
    ("Algebraic expressions", "Algebraic identities", "prereq", 0.7, "Identities are special expressions"),
    ("Triangles", "Right-angled triangle", "part_of", 0.7, "A kind of triangle"),
    ("Right-angled triangle", "Pythagoras theorem", "prereq", 0.9, "The theorem is about right-angled triangles"),
    ("Squares and square roots", "Pythagoras theorem", "prereq", 0.8, "The theorem squares the sides"),
    ("Triangles", "Quadrilaterals", "related", 0.4, "A diagonal splits a quadrilateral into triangles"),
    ("Area and perimeter", "Volume and surface area", "builds_on", 0.7, "From flat shapes to solids"),
    ("Squares and square roots", "Area and perimeter", "applies_in", 0.5, "The area of a square"),
    ("Ratios", "Percentage", "prereq", 0.8, "A percentage is a ratio out of 100"),
    ("Data handling", "Probability", "prereq", 0.6, "Probability is read from data"),
    ("Percentage", "Data handling", "applies_in", 0.5, "Pie charts show percentages"),
    ("Data handling", "Pollution", "applies_in", 0.6, "Pollution is measured and compared with data"),
    ("Parts of speech", "Tenses", "prereq", 0.8, "A tense is a form of the verb"),
    ("Tenses", "Active and passive voice", "prereq", 0.7, "Voice changes keep the tense"),
    ("Tenses", "Direct and indirect speech", "prereq", 0.7, "Reported speech shifts the tense"),
    ("Reading comprehension", "Essay writing", "related", 0.5, "Reading well and writing well grow together"),
    ("Letter writing", "Essay writing", "related", 0.5, "Both plan an opening, a body and a close"),
    ("Parts of speech", "Letter writing", "prereq", 0.5, "Clear sentences need the right words"),
    ("Reading comprehension", "Poetry", "prereq", 0.5, "Reading closely before reading a poem"),
    ("Advent of the Europeans", "Indian freedom struggle", "prereq", 0.8, "Colonial rule is what the struggle was against"),
    ("Indian freedom struggle", "Indian Constitution", "builds_on", 0.7, "Independence led to the Constitution"),
    ("Fundamental rights", "Indian Constitution", "part_of", 0.8, "Rights the Constitution guarantees"),
    ("Money and banking", "Taxation", "prereq", 0.6, "Taxes are paid and spent as money"),
    ("Rocks and soil", "Weather and climate", "related", 0.4, "Weather wears rocks down into soil"),
    ("Data handling", "Weather and climate", "applies_in", 0.7, "Rainfall and temperature are read as data"),
    ("Pollution", "Weather and climate", "related", 0.5, "Pollution changes the climate"),
    ("Matter", "Rocks and soil", "applies_in", 0.5, "Rocks are made of minerals, a kind of matter"),
    ("Percentage", "Money and banking", "applies_in", 0.8, "Interest is a percentage"),
    ("Ratios", "Taxation", "applies_in", 0.6, "Tax is a share of income"),
    ("Algorithms", "Flowcharts", "part_of", 0.8, "A flowchart draws an algorithm"),
    ("Algorithms", "Programming basics", "prereq", 0.8, "A program is an algorithm a computer can run"),
    ("Data handling", "Spreadsheets", "applies_in", 0.7, "Spreadsheets organise and chart data"),
    ("Algebraic expressions", "Programming basics", "applies_in", 0.6, "Variables in code work like variables in algebra"),
    ("Light", "Colour theory", "applies_in", 0.7, "Colours are light of different kinds"),
    ("Sound", "Rhythm", "applies_in", 0.6, "Rhythm is a pattern of sounds"),
    ("Essay writing", "Public speaking", "applies_in", 0.6, "A good talk is planned like an essay"),
    ("Public speaking", "Giving feedback", "related", 0.5, "Both are about saying things clearly to people"),
    ("Percentage", "Budgeting", "applies_in", 0.8, "A budget splits money into shares"),
    ("Saving", "Budgeting", "part_of", 0.8, "Saving is part of every budget"),
    ("Money and banking", "Saving", "applies_in", 0.6, "Banks keep savings and pay interest"),
    ("Critical thinking", "Problem solving", "prereq", 0.7, "Weigh the problem before solving it"),
    ("Algorithms", "Problem solving", "applies_in", 0.7, "An algorithm is a planned solution"),
    ("Linear equations", "Problem solving", "applies_in", 0.6, "Word problems turn into equations"),
    ("Internet safety", "Critical thinking", "related", 0.5, "Spotting a scam is critical thinking"),
    ("Time management", "Teamwork", "related", 0.4, "Teams keep to a shared plan"),
    ("Giving feedback", "Teamwork", "applies_in", 0.6, "Good teams give each other feedback"),
]


def norm(s: str) -> str:
    import re
    s = re.sub(r"[^a-z0-9 ]+", " ", (s or "").lower())
    s = re.sub(r"\s+", " ", s).strip()
    # one crude singular, applied the same way on both sides of every match: "triangles" and "triangle" meet
    words = [w[:-1] if len(w) > 4 and w.endswith("s") and not w.endswith(("ss", "is", "us")) else w for w in s.split()]
    return " ".join(words)


def slugify(s: str) -> str:
    import re
    return re.sub(r"[^a-z0-9]+", "-", (s or "").lower()).strip("-")[:170] or "concept"


def ensure_universe(db: Session):
    """Galaxies and constellations. Safe to run on every startup: adds what is missing, changes nothing else."""
    from .models import UDomain, UArea
    have = {d.key: d for d in db.query(UDomain)}
    for key, name, colour, order in DOMAINS:
        if key not in have:
            d = UDomain(key=key, name=name, colour=colour, order=order); db.add(d); db.flush(); have[key] = d
    areas = {a.key for a in db.query(UArea)}
    for dkey, rows in AREAS.items():
        for i, (akey, name, hints) in enumerate(rows):
            full = f"{dkey}.{akey}"
            if full not in areas:
                db.add(UArea(domain_id=have[dkey].id, key=full, name=name, order=i, hints=hints))
    db.commit()


def load_starter(db: Session, by: str = "EduVerse starter registry"):
    """The curated starter registry, approved. Publishing is left to the caller (universe.publish)."""
    from .models import UArea, UConcept, UAlias, UEdge
    ensure_universe(db)
    areas = {a.key.split(".", 1)[1]: a for a in db.query(UArea)}
    ids = {}
    for name, akey, tier, summary, aliases in STARTER:
        slug = slugify(name)
        c = db.query(UConcept).filter_by(slug=slug).first()
        if not c:
            c = UConcept(area_id=areas[akey].id, name=name, slug=slug, tier=tier, score=0.75 if tier == "major" else 0.55,
                         status="approved", core=tier == "major", summary=summary, origin="curated", note=NOTE, reviewed_by=by,
                         signals={"curated": True})
            db.add(c); db.flush()
        ids[name] = c.id
        for a in [name, *aliases]:
            k = norm(a)
            if not db.query(UAlias).filter_by(concept_id=c.id, key=k).first():
                db.add(UAlias(concept_id=c.id, alias=a, key=k)); db.flush()
    for s, d, t, w, why in STARTER_EDGES:
        if not db.query(UEdge).filter_by(src_id=ids[s], dst_id=ids[d], type=t).first():
            db.add(UEdge(src_id=ids[s], dst_id=ids[d], type=t, weight=w, origin="curated", reason=why, status="approved"))
    db.commit()
    return ids


if __name__ == "__main__":
    from .db import SessionLocal, Base, engine
    from . import models  # noqa: F401
    Base.metadata.create_all(engine)
    with SessionLocal() as db:
        ensure_universe(db)
        if "--starter" in sys.argv:
            load_starter(db)
            from .universe import publish
            v = publish(db, by="EduVerse starter registry", note="Starter registry")
            print("Published graph version", v["version"])
        else:
            print("Galaxies and constellations ready")


# ---------------------------------------------------------------- Data and AI: "Attention Is All You Need" (Vaswani et al., NeurIPS 2017)
# Stars from the Transformer paper, in the Computers galaxy, linked to the school maths and grammar they rest on.
PAPER_NOTE = "From the paper Attention Is All You Need (Vaswani et al., NeurIPS 2017). Curated by EduVerse; reviewers may edit, merge or retire."
PAPER_TOPICS = [
    ("Neural networks", "data", "major", "A computer model that learns patterns from examples, made of layers of simple units.", ["neural network", "deep learning"]),
    ("Recurrent neural networks", "data", "sub", "Models that read a sentence one word at a time, carrying a memory forward. Slow, because each step waits for the last.", ["rnn", "lstm"]),
    ("Word embeddings", "data", "sub", "Each word becomes a list of numbers (a vector), so words with similar meaning get similar numbers.", ["embedding", "embeddings"]),
    ("Softmax", "data", "sub", "Turns a list of scores into probabilities that add up to 1, using powers of e.", []),
    ("Attention", "data", "major", "For each word, the model decides which other words matter most and takes a weighted mix of them.", ["attention mechanism"]),
    ("Scaled dot-product attention", "data", "sub", "Score each query against each key with a dot product, divide by the square root of the key size, softmax, then mix the values.", ["dot-product attention"]),
    ("Self-attention", "data", "major", "Every word in a sentence looks at every other word in the same sentence, all at once.", ["intra-attention"]),
    ("Multi-head attention", "data", "sub", "Several attention heads run side by side (8 in the paper), each free to look for a different kind of relationship.", ["attention heads"]),
    ("Positional encoding", "data", "sub", "Sine and cosine waves added to each word's numbers, so the model knows word order.", ["positional embeddings"]),
    ("Encoder and decoder", "data", "sub", "The encoder reads the input sentence; the decoder writes the output one word at a time, attending to the encoder.", ["encoder-decoder"]),
    ("Transformer", "data", "major", "A model built only from attention, with no recurrence, so it trains in parallel. It set new records in translation in 2017 and underlies today's large language models.", ["transformers"]),
    ("Machine translation", "data", "sub", "Computers translating text from one language to another, such as English to German.", ["translation"]),
]
PAPER_EDGES = [
    ("Algorithms", "Neural networks", "prereq", 0.6, "A neural network is an algorithm that learns its own rules from examples"),
    ("Neural networks", "Recurrent neural networks", "prereq", 0.7, "An RNN is a neural network that reads in order"),
    ("Neural networks", "Word embeddings", "prereq", 0.7, "Embeddings are numbers a network learns for each word"),
    ("Exponents and powers", "Softmax", "applies_in", 0.6, "Softmax raises e to the power of each score"),
    ("Probability", "Softmax", "applies_in", 0.7, "Softmax turns scores into probabilities that add up to 1"),
    ("Word embeddings", "Attention", "prereq", 0.7, "Attention compares words through their numbers"),
    ("Softmax", "Attention", "part_of", 0.7, "Softmax turns attention scores into weights"),
    ("Recurrent neural networks", "Attention", "prereq", 0.5, "Attention was first added on top of RNNs for translation"),
    ("Attention", "Scaled dot-product attention", "prereq", 0.7, "The exact recipe the Transformer uses for attention"),
    ("Squares and square roots", "Scaled dot-product attention", "applies_in", 0.6, "Scores are divided by the square root of the key size"),
    ("Attention", "Self-attention", "prereq", 0.8, "Self-attention is attention within one sentence"),
    ("Parts of speech", "Self-attention", "applies_in", 0.5, "Attention heads learn sentence structure, such as which noun a verb belongs to"),
    ("Self-attention", "Multi-head attention", "prereq", 0.7, "Many self-attentions side by side"),
    ("Multi-head attention", "Transformer", "part_of", 0.8, "Every Transformer layer is built around multi-head attention"),
    ("Positional encoding", "Transformer", "part_of", 0.7, "Gives the Transformer a sense of word order"),
    ("Encoder and decoder", "Transformer", "part_of", 0.7, "The Transformer is an encoder and a decoder made of attention layers"),
    ("Recurrent neural networks", "Transformer", "prereq", 0.4, "The Transformer replaced recurrence with attention"),
    ("Transformer", "Machine translation", "applies_in", 0.8, "Its first job: English to German and English to French"),
]


def load_paper_topics(db: Session, by: str = "EduVerse curated (Transformer paper)") -> int:
    """Adds the Transformer paper's stars and links, approved. Returns how many stars were new; publish if any."""
    from .models import UArea, UConcept, UAlias, UEdge
    ensure_universe(db)
    areas = {a.key.split(".", 1)[1]: a for a in db.query(UArea)}
    new = 0
    for name, akey, tier, summary, aliases in PAPER_TOPICS:
        slug = slugify(name)
        c = db.query(UConcept).filter_by(slug=slug).first()
        if not c:
            c = UConcept(area_id=areas[akey].id, name=name, slug=slug, tier=tier, score=0.75 if tier == "major" else 0.55,
                         status="approved", core=tier == "major", summary=summary, origin="curated", note=PAPER_NOTE, reviewed_by=by,
                         signals={"curated": True, "source": "Attention Is All You Need"})
            db.add(c); db.flush(); new += 1
        for a in [name, *aliases]:
            k = norm(a)
            if not db.query(UAlias).filter_by(concept_id=c.id, key=k).first():
                db.add(UAlias(concept_id=c.id, alias=a, key=k)); db.flush()
    ids = {c.name: c.id for c in db.query(UConcept).filter(UConcept.name.in_({x for e in PAPER_EDGES for x in e[:2]}))}
    for s, d, t, w, why in PAPER_EDGES:
        if s in ids and d in ids and not db.query(UEdge).filter_by(src_id=ids[s], dst_id=ids[d], type=t).first():
            db.add(UEdge(src_id=ids[s], dst_id=ids[d], type=t, weight=w, origin="curated", reason=why, status="approved")); new += 1
    db.commit()
    return new
