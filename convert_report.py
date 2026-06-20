import os
import re
import sys

try:
    import docx
    from docx.shared import Inches, Pt, RGBColor
    from docx.enum.text import WD_ALIGN_PARAGRAPH
    from docx.oxml import OxmlElement
    from docx.oxml.ns import qn
except ImportError:
    print("Error: python-docx is required. Please install it using: pip install python-docx")
    sys.exit(1)

# Paths
ART_DIR = r"C:\Users\roman\.gemini\antigravity-ide\brain\bdb44b95-3bd3-4d7b-a39a-7bd8a58140a6"
MD_PATH = os.path.join(ART_DIR, "project_audit_and_roadmap.md")
CWD = r"c:\Users\roman\Desktop\kursova\Text_Analizer1"

MD_WORK_PATH = os.path.join(CWD, "project_audit_and_roadmap.md")
HTML_PATH = os.path.join(CWD, "project_audit_and_roadmap.html")
DOCX_PATH = os.path.join(CWD, "project_audit_and_roadmap.docx")

def copy_md_file():
    if not os.path.exists(MD_PATH):
        print(f"Error: Source MD file not found at {MD_PATH}")
        sys.exit(1)
    with open(MD_PATH, "r", encoding="utf-8") as f:
        content = f.read()
    with open(MD_WORK_PATH, "w", encoding="utf-8") as f:
        f.write(content)
    print(f"Copied markdown to {MD_WORK_PATH}")
    return content

def parse_markdown_to_html(md_text):
    # Prepare HTML converter
    lines = md_text.split("\n")
    html_out = []
    
    in_code_block = False
    in_list = False
    in_table = False
    code_content = []
    table_rows = []
    
    # Simple formatting helper
    def inline_format(text):
        # Escaping
        text = text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
        # Bold
        text = re.sub(r'\*\*(.*?)\*\*', r'<strong>\1</strong>', text)
        # Italic
        text = re.sub(r'\*(.*?)\*', r'<em>\1</em>', text)
        text = re.sub(r'_(.*?)_', r'<em>\1</em>', text)
        # Inline code
        text = re.sub(r'`(.*?)`', r'<code>\1</code>', text)
        # File/normal links
        text = re.sub(r'\[(.*?)\]\((.*?)\)', r'<a href="\2" target="_blank">\1</a>', text)
        return text

    for line in lines:
        stripped = line.strip()
        
        # Code block toggle
        if stripped.startswith("```"):
            if in_code_block:
                in_code_block = False
                lang_class = "language-" + code_lang if code_lang else ""
                code_text = "\n".join(code_content)
                if code_lang == "mermaid":
                    html_out.append(f'<div class="mermaid">{code_text}</div>')
                else:
                    html_out.append(f'<pre><code class="{lang_class}">{code_text}</code></pre>')
                code_content = []
            else:
                in_code_block = True
                code_lang = stripped[3:].strip()
            continue
            
        if in_code_block:
            code_content.append(line)
            continue
            
        # Lists
        if stripped.startswith("- ") or stripped.startswith("* ") or (stripped.startswith("1. ") or re.match(r'^\d+\.\s', stripped)):
            if not in_list:
                html_out.append("<ul>")
                in_list = True
            
            # Extract item text
            if stripped.startswith("- ") or stripped.startswith("* "):
                item_text = stripped[2:]
            else:
                item_text = stripped[stripped.find(".")+1:].strip()
                
            html_out.append(f"<li>{inline_format(item_text)}</li>")
            continue
        else:
            if in_list:
                html_out.append("</ul>")
                in_list = False
                
        # Tables
        if stripped.startswith("|"):
            in_table = True
            parts = [p.strip() for p in stripped.split("|")[1:-1]]
            # Check if this is a separator line like | :--- | :--- |
            is_separator = all(re.match(r'^:?-+:?$', p) for p in parts)
            if not is_separator:
                table_rows.append(parts)
            continue
        else:
            if in_table:
                # Render table
                html_out.append("<table>")
                # First row is header
                if table_rows:
                    html_out.append("<thead><tr>")
                    for col in table_rows[0]:
                        html_out.append(f"<th>{inline_format(col)}</th>")
                    html_out.append("</tr></thead>")
                    
                    if len(table_rows) > 1:
                        html_out.append("<tbody>")
                        for row in table_rows[1:]:
                            html_out.append("<tr>")
                            for col in row:
                                html_out.append(f"<td>{inline_format(col)}</td>")
                            html_out.append("</tr>")
                        html_out.append("</tbody>")
                html_out.append("</table>")
                in_table = False
                table_rows = []
                
        # Headings
        if stripped.startswith("#"):
            h_level = len(re.match(r'^#+', stripped).group())
            h_text = stripped[h_level:].strip()
            html_out.append(f"<h{h_level}>{inline_format(h_text)}</h{h_level}>")
            continue
            
        # Blockquotes & Alerts
        if stripped.startswith(">"):
            alert_match = re.match(r'^>\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]', stripped)
            if alert_match:
                alert_type = alert_match.group(1).lower()
                html_out.append(f'<div class="alert alert-{alert_type}">')
            else:
                # Normal quote or content of alert
                quote_content = stripped[1:].strip()
                if html_out and html_out[-1].startswith('<div class="alert'):
                    # Append inside alert
                    html_out.append(f'<p>{inline_format(quote_content)}</p></div>')
                else:
                    html_out.append(f'<blockquote>{inline_format(quote_content)}</blockquote>')
            continue
            
        # Horizonal rule
        if stripped == "---":
            html_out.append("<hr/>")
            continue
            
        # Empty lines
        if not stripped:
            continue
            
        # Regular paragraph
        html_out.append(f"<p>{inline_format(stripped)}</p>")
        
    return "\n".join(html_out)

def build_html_report(md_text):
    body_content = parse_markdown_to_html(md_text)
    
    html_template = f"""<!DOCTYPE html>
<html lang="uk">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Технічний аудит та дорожня карта розвитку проєкту "AI Text Analyzer"</title>
    <!-- Google Fonts -->
    <link rel="preconnect" href="https://fonts.googleapis.com">
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
    <link href="https://fonts.googleapis.com/css2?family=Outfit:wght@300;400;500;600;700;800&family=Plus+Jakarta+Sans:wght@300;400;500;600;700;800&family=Fira+Code:wght@400;500&display=swap" rel="stylesheet">
    
    <!-- Mermaid CDN -->
    <script src="https://cdn.jsdelivr.net/npm/mermaid@10/dist/mermaid.min.js"></script>
    <script>
        mermaid.initialize({{ 
            startOnLoad: true, 
            theme: 'default',
            securityLevel: 'loose',
            flowchart: {{ useMaxWidth: true, htmlLabels: true }}
        }});
    </script>
    
    <style>
        :root {{
            --primary: #4F46E5;
            --primary-light: #818CF8;
            --secondary: #0F172A;
            --bg-page: #F8FAFC;
            --bg-card: #FFFFFF;
            --text-main: #334155;
            --text-dark: #0F172A;
            --text-muted: #64748B;
            --border: #E2E8F0;
            --shadow: 0 4px 6px -1px rgb(0 0 0 / 0.05), 0 2px 4px -2px rgb(0 0 0 / 0.05);
            --shadow-lg: 0 10px 15px -3px rgb(0 0 0 / 0.05), 0 4px 6px -4px rgb(0 0 0 / 0.05);
            
            --note-color: #3B82F6;
            --tip-color: #10B981;
            --warn-color: #F59E0B;
            --danger-color: #EF4444;
        }}

        body {{
            font-family: 'Plus Jakarta Sans', sans-serif;
            background-color: var(--bg-page);
            color: var(--text-main);
            margin: 0;
            padding: 0;
            line-height: 1.7;
            -webkit-font-smoothing: antialiased;
        }}

        .wrapper {{
            max-width: 960px;
            margin: 3rem auto;
            padding: 3rem;
            background: var(--bg-card);
            border-radius: 24px;
            box-shadow: var(--shadow-lg);
            border: 1px solid var(--border);
        }}

        /* Typography */
        h1, h2, h3, h4 {{
            font-family: 'Outfit', sans-serif;
            color: var(--text-dark);
            font-weight: 700;
            margin-top: 2.2rem;
            margin-bottom: 1rem;
            line-height: 1.3;
        }}

        h1 {{
            font-size: 2.5rem;
            text-align: center;
            background: linear-gradient(135deg, #4F46E5 0%, #818CF8 100%);
            -webkit-background-clip: text;
            -webkit-text-fill-color: transparent;
            margin-top: 0;
            margin-bottom: 2.5rem;
            padding-bottom: 1.5rem;
            border-bottom: 2px solid var(--border);
        }}

        h2 {{
            font-size: 1.8rem;
            border-bottom: 2px solid var(--border);
            padding-bottom: 0.5rem;
            margin-top: 3rem;
            display: flex;
            align-items: center;
            gap: 0.5rem;
        }}

        h3 {{
            font-size: 1.35rem;
            color: #4F46E5;
        }}

        h4 {{
            font-size: 1.1rem;
            margin-bottom: 0.5rem;
        }}

        p {{
            margin-top: 0;
            margin-bottom: 1.25rem;
        }}

        a {{
            color: var(--primary);
            text-decoration: none;
            font-weight: 600;
            border-bottom: 1px dashed var(--primary-light);
            transition: all 0.2s ease;
        }}

        a:hover {{
            color: #3730A3;
            border-bottom-style: solid;
        }}

        /* Lists */
        ul {{
            margin-top: 0;
            margin-bottom: 1.5rem;
            padding-left: 1.5rem;
        }}

        li {{
            margin-bottom: 0.5rem;
        }}

        /* Tables */
        table {{
            width: 100%;
            border-collapse: collapse;
            margin: 2rem 0;
            box-shadow: var(--shadow);
            border-radius: 12px;
            overflow: hidden;
            border: 1px solid var(--border);
        }}

        th, td {{
            padding: 1rem 1.25rem;
            text-align: left;
        }}

        th {{
            background-color: #F1F5F9;
            color: var(--text-dark);
            font-weight: 700;
            font-family: 'Outfit', sans-serif;
            font-size: 0.95rem;
            text-transform: uppercase;
            letter-spacing: 0.05em;
            border-bottom: 2px solid var(--border);
        }}

        td {{
            border-bottom: 1px solid var(--border);
            font-size: 0.95rem;
        }}

        tr:last-child td {{
            border-bottom: none;
        }}

        tr:nth-child(even) {{
            background-color: #F8FAFC;
        }}

        /* Code and Pre */
        pre {{
            background-color: #0F172A;
            color: #E2E8F0;
            padding: 1.5rem;
            border-radius: 16px;
            overflow-x: auto;
            font-family: 'Fira Code', monospace;
            font-size: 0.9rem;
            margin: 1.5rem 0;
            border: 1px solid #1E293B;
            box-shadow: var(--shadow);
        }}

        code {{
            font-family: 'Fira Code', monospace;
            background-color: #F1F5F9;
            color: #EF4444;
            padding: 0.15rem 0.4rem;
            border-radius: 6px;
            font-size: 0.88em;
        }}

        pre code {{
            background-color: transparent;
            color: inherit;
            padding: 0;
            border-radius: 0;
            font-size: inherit;
        }}

        /* Alerts & Blockquotes */
        .alert {{
            padding: 1.25rem 1.5rem;
            border-left: 6px solid;
            border-radius: 12px;
            margin: 1.5rem 0;
            background-color: #F8FAFC;
            box-shadow: var(--shadow);
        }}

        .alert p {{
            margin: 0;
        }}

        .alert-note {{
            border-left-color: var(--note-color);
            background-color: #EFF6FF;
            color: #1E40AF;
        }}

        .alert-tip {{
            border-left-color: var(--tip-color);
            background-color: #ECFDF5;
            color: #065F46;
        }}

        .alert-important {{
            border-left-color: var(--primary);
            background-color: #EEF2F6;
            color: var(--text-dark);
        }}

        .alert-warning {{
            border-left-color: var(--warn-color);
            background-color: #FFFBEB;
            color: #92400E;
        }}

        .alert-caution {{
            border-left-color: var(--danger-color);
            background-color: #FEF2F2;
            color: #991B1B;
        }}

        blockquote {{
            margin: 1.5rem 0;
            padding: 0.75rem 1.5rem;
            border-left: 4px solid var(--border);
            color: var(--text-muted);
            font-style: italic;
        }}

        /* Mermaid */
        .mermaid {{
            display: flex;
            justify-content: center;
            background: #FAFAFA;
            padding: 1.5rem;
            border-radius: 16px;
            border: 1px solid var(--border);
            margin: 2rem 0;
            overflow-x: auto;
        }}

        /* Print and Utilities */
        .print-btn {{
            position: fixed;
            bottom: 2rem;
            right: 2rem;
            background: var(--primary);
            color: white;
            border: none;
            padding: 1rem 1.5rem;
            border-radius: 50px;
            font-family: 'Outfit', sans-serif;
            font-weight: 700;
            font-size: 1rem;
            cursor: pointer;
            box-shadow: 0 10px 25px -5px rgba(79, 70, 229, 0.4);
            transition: all 0.2s ease;
            z-index: 100;
            display: flex;
            align-items: center;
            gap: 0.5rem;
        }}

        .print-btn:hover {{
            background: #3730A3;
            transform: translateY(-2px);
        }}

        hr {{
            border: none;
            border-top: 1px solid var(--border);
            margin: 3rem 0;
        }}

        @media (max-width: 768px) {{
            .wrapper {{
                margin: 0;
                padding: 1.5rem;
                border-radius: 0;
                border: none;
                box-shadow: none;
            }}
            h1 {{
                font-size: 1.8rem;
            }}
            h2 {{
                font-size: 1.4rem;
            }}
        }}

        @media print {{
            body {{
                background-color: white;
            }}
            .wrapper {{
                box-shadow: none;
                border: none;
                padding: 0;
                margin: 0;
                max-width: 100%;
            }}
            .print-btn {{
                display: none;
            }}
        }}
    </style>
</head>
<body>
    <div class="wrapper">
        {body_content}
    </div>
    
    <button class="print-btn" onclick="window.print()">
        🖨️ Зберегти як PDF / Друкувати
    </button>
</body>
</html>
"""
    with open(HTML_PATH, "w", encoding="utf-8") as f:
        f.write(html_template)
    print(f"Generated HTML report at {HTML_PATH}")

def build_docx_report(md_text):
    doc = docx.Document()
    
    # Custom styles config
    styles = doc.styles
    
    # Normal style font
    style_normal = styles['Normal']
    style_normal.font.name = 'Arial'
    style_normal.font.size = Pt(11)
    style_normal.font.color.rgb = RGBColor(0x33, 0x41, 0x55) # text-main
    
    # Page layout margins
    sections = doc.sections
    for section in sections:
        section.top_margin = Inches(1)
        section.bottom_margin = Inches(1)
        section.left_margin = Inches(1)
        section.right_margin = Inches(1)
        
    lines = md_text.split("\n")
    
    in_code_block = False
    in_list = False
    in_table = False
    
    code_content = []
    table_rows = []
    
    # Helper to add inline formatting
    def add_formatted_run(paragraph, text):
        # We parse bold ** and inline ticks `
        parts = re.split(r'(\*\*.*?\*\*|`.*?`)', text)
        for part in parts:
            if not part:
                continue
            if part.startswith("**") and part.endswith("**"):
                run = paragraph.add_run(part[2:-2])
                run.bold = True
            elif part.startswith("`") and part.endswith("`"):
                run = paragraph.add_run(part[1:-1])
                run.font.name = 'Consolas'
                run.font.color.rgb = RGBColor(0xEF, 0x44, 0x44)
            else:
                paragraph.add_run(part)

    # Document Title
    title_p = doc.add_paragraph()
    title_p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    run = title_p.add_run("Технічний аудит та дорожня карта розвитку проєкту \"AI Text Analyzer\"")
    run.font.name = 'Arial'
    run.font.size = Pt(22)
    run.bold = True
    run.font.color.rgb = RGBColor(0x4F, 0x46, 0x55)
    
    # Subtitle or metadata
    doc.add_paragraph("Для виробничої практики та дипломної роботи\n").alignment = WD_ALIGN_PARAGRAPH.CENTER
    
    for line in lines:
        stripped = line.strip()
        
        # Code block
        if stripped.startswith("```"):
            if in_code_block:
                in_code_block = False
                p = doc.add_paragraph()
                p.paragraph_format.left_indent = Inches(0.5)
                # Background gray shading can be simulated or we just write code in Consolas
                code_text = "\n".join(code_content)
                run = p.add_run(code_text)
                run.font.name = 'Consolas'
                run.font.size = Pt(9.5)
                run.font.color.rgb = RGBColor(0x0F, 0x17, 0x2A)
                code_content = []
            else:
                in_code_block = True
            continue
            
        if in_code_block:
            code_content.append(line)
            continue
            
        # Lists
        if stripped.startswith("- ") or stripped.startswith("* ") or (stripped.startswith("1. ") or re.match(r'^\d+\.\s', stripped)):
            in_list = True
            
            # Extract item text
            if stripped.startswith("- ") or stripped.startswith("* "):
                item_text = stripped[2:]
            else:
                item_text = stripped[stripped.find(".")+1:].strip()
                
            p = doc.add_paragraph(style='List Bullet')
            add_formatted_run(p, item_text)
            continue
        else:
            in_list = False
            
        # Tables
        if stripped.startswith("|"):
            in_table = True
            parts = [p.strip() for p in stripped.split("|")[1:-1]]
            is_separator = all(re.match(r'^:?-+:?$', p) for p in parts)
            if not is_separator:
                table_rows.append(parts)
            continue
        else:
            if in_table:
                if table_rows:
                    # Add table
                    docx_table = doc.add_table(rows=len(table_rows), cols=len(table_rows[0]))
                    docx_table.style = 'Light Shading Accent 1'
                    for r_idx, row_data in enumerate(table_rows):
                        for c_idx, cell_data in enumerate(row_data):
                            cell = docx_table.cell(r_idx, c_idx)
                            # Formatting
                            p = cell.paragraphs[0]
                            if r_idx == 0:
                                run = p.add_run(cell_data)
                                run.bold = True
                                run.font.size = Pt(10)
                            else:
                                add_formatted_run(p, cell_data)
                in_table = False
                table_rows = []
                
        # Headings
        if stripped.startswith("#"):
            h_level = len(re.match(r'^#+', stripped).group())
            h_text = stripped[h_level:].strip()
            
            # Translate to doc heading level
            if h_level == 1:
                p = doc.add_paragraph()
                run = p.add_run(h_text)
                run.font.name = 'Arial'
                run.font.size = Pt(18)
                run.bold = True
                run.font.color.rgb = RGBColor(0x0F, 0x17, 0x2A)
            elif h_level == 2:
                p = doc.add_paragraph()
                run = p.add_run(h_text)
                run.font.name = 'Arial'
                run.font.size = Pt(14)
                run.bold = True
                run.font.color.rgb = RGBColor(0x4F, 0x46, 0xED)
            else:
                p = doc.add_paragraph()
                run = p.add_run(h_text)
                run.font.name = 'Arial'
                run.font.size = Pt(12)
                run.bold = True
                run.font.color.rgb = RGBColor(0x33, 0x41, 0x55)
            continue
            
        # Blockquotes / Alert styling
        if stripped.startswith(">"):
            p = doc.add_paragraph()
            p.paragraph_format.left_indent = Inches(0.4)
            # Remove alert header if any
            clean_text = stripped[1:].strip()
            clean_text = re.sub(r'^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*', '', clean_text)
            
            run = p.add_run("📎 ")
            add_formatted_run(p, clean_text)
            run = p.runs[0]
            run.italic = True
            continue
            
        # Empty lines
        if not stripped:
            continue
            
        # Regular paragraph
        p = doc.add_paragraph()
        add_formatted_run(p, stripped)
        
    doc.save(DOCX_PATH)
    print(f"Generated DOCX report at {DOCX_PATH}")

if __name__ == "__main__":
    md_content = copy_md_file()
    build_html_report(md_content)
    build_docx_report(md_content)
    print("All conversion operations completed successfully!")
