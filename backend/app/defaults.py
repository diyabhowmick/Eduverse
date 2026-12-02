"""Default platform settings. Stored in the settings table on first run; edited by Super Admin."""

AI = {
    "provider": "ollama",  # ollama | anthropic | openai
    "providers": {
        "ollama": {"base_url": "http://localhost:11434", "model": "qwen3.5:4b", "api_key": ""},
        "anthropic": {"base_url": "https://api.anthropic.com", "model": "claude-sonnet-4-6", "api_key": ""},
        "openai": {"base_url": "https://api.openai.com/v1", "model": "gpt-4.1-mini", "api_key": ""},
    },
    "exam_model": "gpt-4.1",       # reads question papers; must accept images
    "answer_model": "gpt-5.5",     # works out the answers
    "m1_model": "qwen3.5:4b",
    "m1_credits_per_page": 1,
    "temperature": 0.3,
    "max_tokens": 800,
    "daily_explanations_per_student": 100,
    "monthly_token_budget": 50000000,
    "depth_rules": {
        "exam": "Short, exam focused, key points and one example.",
        "concept_clarity": "Plain explanation, one analogy, one worked example.",
        "curiosity": "Explain the why and real world uses.",
        "research": "First principles, history and links to higher classes.",
    },
    # Explanations written once and served from storage. The model is only asked when nothing saved fits.
    "prestore": {
        "level2": True,              # writing ahead also picks the hard words inside each level 1 answer and explains them once per book
        "terms_per_explanation": 4,  # most level 2 words picked from one level 1 answer
        "auto_on_live": True,        # publishing a textbook with nothing written yet starts writing ahead
        "require_approval": True,    # a textbook cannot go live until a reviewer has approved its level 1 and level 2 explanations
        "match_high": 0.6,           # a student's own question this close to something saved is answered from it, with no model call
        "match_low": 0.28,           # between low and high, the model writes two or three lines that lead into the saved answer
        "embeddings": "local",       # local (free, no model) | openai (text-embedding-3-small, uses the OpenAI key)
        "drawing_calls_per_book": 40,  # most model calls writing ahead makes for drawings, per book, over every run; a declined term uses one (feature drawings_in_prepare)
        "recaps_per_book": 200,      # most sections writing ahead recaps, per version of a book, over every run; one the gate refuses counts too
                                     # (feature recaps_in_prepare). A Class 10 Science book has about 140 numbered sections
    },
}

BRANDING = {
    "product_name": "EduVerse",
    "company_name": "zPROx.AI",
    "tagline": "Automate everything effortlessly",
    "accent": "#E0212F",
    "font": "Arial",
    "support_email": "",
}

FEATURES = {
    "student_store": True,
    "public_signup": True,     # individuals (B2C) can create their own student account
    "exam_track": True,        # exam packs: past papers, recap, mock tests
    "upcoming_books": True,
    "explain_panel": True,
    "notebook": True,
    "practice_questions": False,
    "knowledge_graph": False,
    "school_bulk_upload": True,
    "dark_mode": True,
    "past_paper_topics": False,    # the reader shows how many past paper questions match each subtopic (past_topics.py)
    "drawings_in_prepare": False,  # writing ahead also asks for a drawing per explanation; a pending drawing then holds up publishing
    "recaps_in_prepare": False,    # writing ahead also writes the key points of each section; a pending recap then holds up publishing
    "recaps_to_students": False,   # students can open a section's approved key points in the reader (recaps.py)
    "drawings_to_students": False, # students see an explanation's approved drawing beneath it in the reader (routers/student.py)
}

PERMISSIONS = {
    "manage_admins": ["super_admin"],
    "manage_pricing": ["super_admin"],
    "manage_schools": ["super_admin"],
    "manage_catalogue": ["super_admin"],
    "run_processing": ["super_admin"],
    "review_books": ["super_admin", "reviewer"],
    "manage_students": ["super_admin", "admin"],
    "assign_books": ["super_admin", "admin"],
    "view_school_analytics": ["super_admin", "admin"],
    "view_platform_analytics": ["super_admin"],
    "read_books": ["student"],
}

M2 = {
    "enabled": True,          # run M2 after conversion, before the reviewer
    "provider": "openai",     # openai | gemini | local
    "providers": {
        "openai": {"base_url": "https://api.openai.com/v1", "model": "gpt-image-1", "api_key": "", "quality": "medium"},
        "gemini": {"base_url": "https://generativelanguage.googleapis.com/v1beta", "model": "gemini-2.5-flash-image", "api_key": ""},
        "local": {"base_url": "http://localhost:7860", "model": "", "api_key": "", "steps": 25},
    },
    "svg_redraw": True,       # diagrams, charts and maps M1 read as a structure are redrawn as SVG, no model
    "svg_kinds": ["diagram", "chart", "map"],
    "generate_kinds": ["photo", "diagram", "chart", "map"],
    "style_prompt": ("Clean, accurate illustration for a school science textbook. Plain white background, "
                     "flat colours, clear outlines, nothing decorative, no watermark, no border. "
                     "Draw only what the description says; do not add objects, people or text that are not in it."),
    "replica": True,          # send the original picture to the image model too, and ask for an exact clean copy
    "deep_describe": True,    # describe each figure again with a strong vision model before drawing it
    "describe_models": {"openai": "gpt-4.1", "gemini": "gemini-2.5-flash"},
    "people": "keep",         # photos or drawings of real people are never generated: keep the printed one, cleaned up
    "size": "auto",           # auto follows the original's shape, or e.g. 1024x1024
    "max_images_per_book": 100,
    "timeout_s": 180,
}

ALL = {"ai": AI, "branding": BRANDING, "features": FEATURES, "permissions": PERMISSIONS}
