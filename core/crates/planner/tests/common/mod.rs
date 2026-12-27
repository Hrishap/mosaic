/// A PDF with one page per string.
pub fn pdf(pages: &[&str]) -> Vec<u8> {
    let n = pages.len();
    let mut objects = vec![
        "<</Type/Catalog/Pages 2 0 R>>".to_string(),
        format!(
            "<</Type/Pages/Count {n}/Kids[{}]>>",
            (0..n)
                .map(|i| format!("{} 0 R ", 4 + 2 * i))
                .collect::<String>()
        ),
        "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>".to_string(),
    ];
    for (i, text) in pages.iter().enumerate() {
        objects.push(format!(
            "<</Type/Page/Parent 2 0 R/MediaBox[0 0 600 800]\
            /Resources<</Font<</F 3 0 R>>>>/Contents {} 0 R>>",
            5 + 2 * i
        ));
        let draw = if text.is_empty() {
            String::new()
        } else {
            format!("BT /F 12 Tf 20 700 Td ({text}) Tj ET")
        };
        objects.push(format!(
            "<</Length {}>>\nstream\n{draw}\nendstream",
            draw.len()
        ));
    }
    let mut out = b"%PDF-1.4\n".to_vec();
    let mut at = Vec::new();
    for (i, o) in objects.iter().enumerate() {
        at.push(out.len());
        out.extend(format!("{} 0 obj\n{o}\nendobj\n", i + 1).into_bytes());
    }
    let xref = out.len();
    out.extend(format!("xref\n0 {}\n0000000000 65535 f \n", at.len() + 1).into_bytes());
    for a in &at {
        out.extend(format!("{a:010} 00000 n \n").into_bytes());
    }
    out.extend(
        format!(
            "trailer\n<</Size {}/Root 1 0 R>>\nstartxref\n{xref}\n%%EOF\n",
            at.len() + 1
        )
        .into_bytes(),
    );
    out
}
