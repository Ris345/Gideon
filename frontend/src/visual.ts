/** Does this request need the webcam frame? Images cost tokens on every tool step. */
export function needsCamera(text: string): boolean {
  // Questions about the Mac's screen use the window tools, not the webcam.
  if (/\b(screen|windows?|desktop|tabs?|terminal|browser|error|page|app)\b/i.test(text)) return false;
  return /\b(see|look(s|ing)?|watch(ing)?|show(ing)? you|camera|webcam|wearing|holding|picture|photo|colou?r|outfit|shirt|hair|face|fingers?|gesture|behind me|in front of (me|you)|my (room|desk|hand)|what(('s| is) (this|that)| am i doing))\b/i.test(text);
}
