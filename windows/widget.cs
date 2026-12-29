// App Hub on the desktop of a Windows PC. Only its icon shows. Point at it and the apps fan out, and lists fan out again.
// It needs nothing but Windows 10 or 11, whose own compiler builds it: see build.cmd.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Drawing.Text;
using System.IO;
using System.Linq;
using System.Net.Http;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: AssemblyTitle("App Hub")]
[assembly: AssemblyVersion("1.0.1.0")]
// Without this, .NET acts like its version of 2010 and only offers encryption that Tailscale refuses.
[assembly: System.Runtime.Versioning.TargetFramework(".NETFramework,Version=v4.8")]

// What the hub says about each app. The names are those in its answer.
class HubApp { public string id, name, state, error, partOf, url; public int? port; public bool? list; }
class Answer { public List<HubApp> apps; }

// One option. Folder is the id of what fans out from it, Live a second address behind its small arrow.
class Chip { public string Text, State, Folder, Link, Live; public Rectangle Box; public long Born; }
// The options that fan out from one point.
class Fan { public List<Chip> Chips = new List<Chip>(); public Point From; public Point[] Beam; public long Born; }

class Widget : Form
{
    const string Key = @"Software\App Hub", RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
    static readonly Color Night = Color.FromArgb(3, 14, 24), Ink = Color.FromArgb(228, 250, 255), Soft = Color.FromArgb(134, 184, 200), Holo = Color.FromArgb(95, 220, 255), Gold = Color.FromArgb(255, 198, 90), Red = Color.FromArgb(255, 122, 99);

    readonly HttpClient http = new HttpClient { Timeout = TimeSpan.FromSeconds(12) };
    readonly System.Windows.Forms.Timer refill = new System.Windows.Forms.Timer { Interval = 15000 }, frame = new System.Windows.Forms.Timer { Interval = 15 };
    readonly Stopwatch clock = Stopwatch.StartNew();
    readonly ContextMenuStrip menu = new ContextMenuStrip();
    readonly Dictionary<string, Bitmap> drawn = new Dictionary<string, Bitmap>();
    readonly bool still;
    List<HubApp> apps = new List<HubApp>();
    List<Fan> fans = new List<Fan>();
    // What is open, from the icon outward: "" for the first fan, then the ids of the lists.
    readonly List<string> path = new List<string>();
    readonly List<long> born = new List<long>();
    string problem = "Connecting", reason;
    Uri hub;
    Font font;
    Bitmap frost, grain;
    Rectangle frostArea;
    Point center, grabbed;
    Chip hot;
    int dpi = 96;
    long hotSince, leftAt = -1, closing = -1;
    bool pressed, moved, busy;

    [STAThread]
    static void Main()
    {
        bool only;
        using (new Mutex(true, "App Hub widget", out only))
        {
            if (!only) return;
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new Widget());
        }
    }

    Widget()
    {
        Text = "App Hub";
        FormBorderStyle = FormBorderStyle.None;
        ShowInTaskbar = false;
        StartPosition = FormStartPosition.Manual;
        AutoScaleMode = AutoScaleMode.None;
        hub = Parse(Saved("Address")) ?? Parse(BuiltIn());
        bool moves;
        still = SystemParametersInfo(0x1042, 0, out moves, 0) && !moves; // "Show animations in Windows" is off

        menu.Items.Add("Open App Hub", null, delegate { OpenHub(); });
        var login = new ToolStripMenuItem("Start with Windows", null, delegate { StartWithWindows(!StartsWithWindows()); });
        menu.Items.Add(login);
        var top = new ToolStripMenuItem("Always on top", null, delegate { Save("OnTop", OnTop ? "0" : "1"); Layer(); });
        menu.Items.Add(top);
        menu.Items.Add("Change address...", null, delegate { AskAddress(); });
        menu.Items.Add("Close", null, delegate { Close(); });
        menu.Opening += delegate { login.Checked = StartsWithWindows(); top.Checked = OnTop; };
        refill.Tick += async delegate { await Refill(); };
        frame.Tick += delegate { Step(); };
    }

    // Drawn with see-through parts, not in the list of Alt+Tab, and never takes the keyboard from what you are doing.
    protected override CreateParams CreateParams { get { var made = base.CreateParams; made.ExStyle |= 0x80000 | 0x80 | 0x8000000; return made; } }
    protected override bool ShowWithoutActivation { get { return true; } }

    protected override async void OnLoad(EventArgs e)
    {
        base.OnLoad(e);
        // Belonging to the desktop keeps it there when "Show desktop" hides everything else.
        SetWindowLongPtr(Handle, -8, FindWindow("Progman", null));
        var area = Screen.PrimaryScreen.WorkingArea;
        SetScale(GetDpiForWindow(Handle));
        center = new Point(area.Right - At(64), area.Top + At(64));
        int x, y;
        var at = (Saved("Place") ?? "").Split(',');
        if (at.Length == 2 && int.TryParse(at[0], out x) && int.TryParse(at[1], out y) && Screen.AllScreens.Any(screen => screen.WorkingArea.Contains(x, y))) center = new Point(x, y);
        Draw();
        Layer();
        if (hub == null) AskAddress();
        refill.Start();
        await Refill();
    }

    int At(double size) { return (int)Math.Round(size * dpi / 96); }
    void SetScale(int value)
    {
        dpi = value;
        if (font != null) font.Dispose();
        font = new Font("Bahnschrift", At(14.5), GraphicsUnit.Pixel);
        Forget();
    }
    void Forget() { foreach (var picture in drawn.Values) picture.Dispose(); drawn.Clear(); }

    async Task Refill()
    {
        if (busy || hub == null) return;
        busy = true;
        try
        {
            var from = hub;
            var answer = new JavaScriptSerializer { MaxJsonLength = int.MaxValue }.Deserialize<Answer>(await http.GetStringAsync(new Uri(from, "/api/apps")));
            if (from == hub) { apps = answer.apps; reason = null; problem = apps.Count == 0 ? "No apps yet" : null; }
        }
        catch (Exception error)
        {
            problem = "No answer. Is Tailscale on?";
            reason = error is TaskCanceledException ? "It took too long" : error.GetBaseException().Message;
        }
        busy = false;
        if (IsDisposed) return;
        Arrange(); Draw();
        if (path.Count == 0 && OnTop) Layer();
    }

    // ---- What to show

    IEnumerable<HubApp> PartsOf(HubApp app) { return apps.Where(part => part.partOf == app.id); }
    bool Trouble(HubApp app) { return app.error != null || (app.list == true && PartsOf(app).Any(Trouble)); }
    string StateOf(HubApp app) { return Trouble(app) ? "crashed" : app.state; }
    Chip ChipFor(HubApp app, bool canEnter)
    {
        var folder = canEnter && (app.list == true || PartsOf(app).Any());
        var local = app.port == null ? null : new UriBuilder(hub) { Port = app.port.Value, Path = "/" }.Uri.AbsoluteUri;
        return new Chip { Text = app.name, State = StateOf(app), Folder = folder ? app.id : null, Link = local ?? app.url, Live = folder ? null : app.url };
    }
    List<Chip> ChipsIn(string id)
    {
        if (problem != null) return new[] { problem, reason }.Where(text => text != null).Select(text => new Chip { Text = text, State = "asleep" }).ToList();
        if (id == "") return apps.Where(app => string.IsNullOrEmpty(app.partOf)).Select(app => ChipFor(app, true)).ToList();
        var group = apps.FirstOrDefault(app => app.id == id);
        if (group == null) return new List<Chip>();
        var list = PartsOf(group).Select(app => ChipFor(app, true)).ToList();
        if (group.list != true) list.Insert(0, ChipFor(group, false));
        if (list.Count == 0) list.Add(new Chip { Text = "Nothing in here yet", State = "asleep" });
        return list;
    }

    // Where everything goes: each fan is a curved column, away from the nearest side of the screen.
    void Arrange()
    {
        var area = Screen.FromPoint(center).WorkingArea;
        int way = center.X > area.X + area.Width / 2 ? -1 : 1, high = At(34), pitch = At(40), edge = center.X + way * At(38);
        var from = center;
        fans = new List<Fan>();
        for (var depth = 0; depth < path.Count; depth++)
        {
            var fan = new Fan { From = from, Born = born[depth], Chips = ChipsIn(path[depth]) };
            var fits = Math.Max(2, (area.Height - At(16)) / pitch);
            if (fan.Chips.Count > fits)
            {
                var rest = fan.Chips.Count - fits + 1;
                fan.Chips = fan.Chips.Take(fits - 1).ToList();
                fan.Chips.Add(new Chip { Text = rest + " more", State = "asleep", Link = new Uri(hub, "/#" + path[depth]).AbsoluteUri });
            }
            int count = fan.Chips.Count, tall = count * pitch;
            if (count == 0) { path.RemoveRange(depth, path.Count - depth); born.RemoveRange(depth, born.Count - depth); break; }
            var wide = Math.Max(At(120), Math.Min(At(problem == null ? 230 : 460), fan.Chips.Max(chip => TextRenderer.MeasureText(chip.Text, font).Width + At(chip.Folder != null || chip.Live != null ? 66 : 44))));
            var top = Math.Max(area.Top + At(8), Math.Min(area.Bottom - At(8) - tall, from.Y - tall / 2));
            double reach = Math.Max(1, Math.Max(from.Y - top, top + tall - from.Y));
            var outer = edge;
            for (var i = 0; i < count; i++)
            {
                var middle = top + i * pitch + pitch / 2;
                var bend = Math.Sqrt(Math.Max(0, 1 - Math.Pow((middle - from.Y) / reach, 2)));
                var near = edge + way * At(8 + 56 * bend);
                var left = Math.Max(area.Left, Math.Min(area.Right - wide, way > 0 ? near : near - wide));
                fan.Chips[i].Box = new Rectangle(left, middle - high / 2, wide, high);
                fan.Chips[i].Born = fan.Born + (still ? 0 : 22 * Math.Abs(i - (from.Y - top) / pitch));
                outer = way > 0 ? Math.Max(outer, left + wide) : Math.Min(outer, left);
            }
            Rectangle a = fan.Chips[0].Box, z = fan.Chips[count - 1].Box;
            fan.Beam = new[] { from, new Point(way > 0 ? a.Left : a.Right, a.Top) }.Concat(fan.Chips.Select(chip => new Point(way > 0 ? chip.Box.Left : chip.Box.Right, chip.Box.Top + high / 2))).Concat(new[] { new Point(way > 0 ? z.Left : z.Right, z.Bottom) }).ToArray();
            fans.Add(fan);
            edge = outer;
            var next = depth + 1 < path.Count ? fan.Chips.FirstOrDefault(chip => chip.Folder == path[depth + 1]) : null;
            if (next == null) { path.RemoveRange(depth + 1, path.Count - depth - 1); born.RemoveRange(depth + 1, born.Count - depth - 1); break; }
            from = new Point(way > 0 ? next.Box.Right : next.Box.Left, next.Box.Top + high / 2);
        }
        // The same option in the new arrangement.
        if (hot != null) hot = fans.SelectMany(fan => fan.Chips).FirstOrDefault(chip => chip.Text == hot.Text && chip.Box == hot.Box);
    }

    // ---- Opening and closing

    bool OnIcon(Point at) { int x = at.X - center.X, y = at.Y - center.Y; return x * x + y * y < At(34) * At(34); }
    static bool Holds(Point[] shape, Point at) { using (var outline = new GraphicsPath()) { outline.AddPolygon(shape); return outline.IsVisible(at); } }

    void OpenFan(int depth, string id)
    {
        path.RemoveRange(depth, path.Count - depth); born.RemoveRange(depth, born.Count - depth);
        path.Add(id); born.Add(clock.ElapsedMilliseconds);
        Arrange();
    }

    void Unfold()
    {
        closing = leftAt = -1;
        if (path.Count > 0) return;
        Freeze();
        SetWindowPos(Handle, new IntPtr(-1), 0, 0, 0, 0, 0x213);
        OpenFan(0, "");
        frame.Start();
        var wait = Refill();
    }

    void Fold()
    {
        frame.Stop();
        path.Clear(); born.Clear(); fans.Clear(); Forget();
        hot = null; closing = leftAt = -1;
        Layer();
        Draw();
    }

    // At rest: above the other windows, or on the desktop behind them.
    static bool OnTop { get { return Saved("OnTop") != "0"; } }
    void Layer() { SetWindowPos(Handle, new IntPtr(OnTop ? -1 : 1), 0, 0, 0, 0, 0x213); }

    // Follows the pointer itself, because the see-through parts of the window do not report it.
    void Step()
    {
        var now = clock.ElapsedMilliseconds;
        if (closing >= 0 && now - closing > (still ? 0 : 140)) { Fold(); return; }
        var at = Cursor.Position;
        Chip over = null;
        var depth = -1;
        for (var i = fans.Count - 1; i >= 0 && over == null; i--) { over = fans[i].Chips.FirstOrDefault(chip => Rectangle.Inflate(chip.Box, At(3), At(3)).Contains(at)); depth = i; }
        if (over != hot) { hot = over; hotSince = now; }
        if (over != null)
        {
            var open = depth + 1 < path.Count ? path[depth + 1] : null;
            // A moment of patience, so crossing other options on the way to an open fan does not close it.
            if (over.Folder != open && now - hotSince > (open == null ? 50 : 190))
            {
                if (over.Folder != null) OpenFan(depth + 1, over.Folder);
                else { path.RemoveRange(depth + 1, path.Count - depth - 1); born.RemoveRange(depth + 1, born.Count - depth - 1); Arrange(); }
            }
        }
        if (over != null || OnIcon(at) || menu.Visible || fans.Any(fan => Holds(fan.Beam, at))) closing = leftAt = -1;
        else if (leftAt < 0) leftAt = now;
        else if (closing < 0 && now - leftAt > 380) closing = now;
        Draw();
    }

    protected override void OnMouseDown(MouseEventArgs e) { grabbed = Cursor.Position; pressed = e.Button == MouseButtons.Left && OnIcon(grabbed); moved = false; }
    protected override void OnMouseMove(MouseEventArgs e)
    {
        var at = Cursor.Position;
        if (pressed && (moved || Math.Abs(at.X - grabbed.X) + Math.Abs(at.Y - grabbed.Y) > At(6)))
        {
            if (!moved) Fold();
            moved = true;
            center.Offset(at.X - grabbed.X, at.Y - grabbed.Y);
            grabbed = at;
            Draw();
        }
        else if (!pressed && OnIcon(at)) Unfold();
    }
    protected override async void OnMouseUp(MouseEventArgs e)
    {
        var at = Cursor.Position;
        var dropped = moved;
        pressed = moved = false;
        if (e.Button == MouseButtons.Right)
        {
            SetForegroundWindow(Handle); // or a click elsewhere would not close the menu
            menu.Show(at);
            return;
        }
        if (e.Button != MouseButtons.Left) return;
        if (dropped) { Save("Place", center.X + "," + center.Y); return; }
        if (OnIcon(at)) { OpenHub(); closing = clock.ElapsedMilliseconds; return; }
        var chip = fans.SelectMany(fan => fan.Chips).LastOrDefault(item => item.Box.Contains(at));
        if (chip == null || chip.Folder != null || chip.Link == null) return;
        Open(chip.Live != null && at.X > chip.Box.Right - At(32) ? chip.Live : chip.Link);
        closing = clock.ElapsedMilliseconds;
        await Task.Delay(3000);
        await Refill();
    }

    // ---- Drawing

    static float Ease(double part) { part = Math.Max(0, Math.Min(1, part)); return (float)(1 - Math.Pow(1 - part, 3)); }
    static Color Fade(Color color, double alpha) { return Color.FromArgb((int)Math.Max(0, Math.Min(255, alpha)), color); }
    static Color ColorOf(string state) { return state == "crashed" ? Red : state == "starting" ? Gold : state == "asleep" ? Soft : Holo; }

    // Frosted glass: a blurred picture of what is behind the fan. It is only kept in memory, and only until the next one.
    void Freeze()
    {
        Forget();
        frostArea = Rectangle.Intersect(Screen.FromPoint(center).Bounds, new Rectangle(center.X - At(900), center.Y - At(700), At(1800), At(1400)));
        const int blur = 14;
        if (frost != null) frost.Dispose();
        frost = null;
        try
        {
            using (var sharp = new Bitmap(frostArea.Width, frostArea.Height, PixelFormat.Format32bppRgb))
            using (var small = new Bitmap(frostArea.Width / blur + 1, frostArea.Height / blur + 1, PixelFormat.Format32bppRgb))
            using (var whole = new ImageAttributes())
            {
                using (var g = Graphics.FromImage(sharp)) g.CopyFromScreen(frostArea.Location, Point.Empty, frostArea.Size);
                whole.SetWrapMode(WrapMode.TileFlipXY);
                Stretch(sharp, small, whole);
                frost = new Bitmap(frostArea.Width, frostArea.Height, PixelFormat.Format32bppRgb);
                Stretch(small, frost, whole);
            }
        }
        catch (Exception) { if (frost != null) frost.Dispose(); frost = null; } // Such as on a locked screen. The glass is then just dark.
    }
    static void Stretch(Bitmap from, Bitmap to, ImageAttributes how)
    {
        using (var g = Graphics.FromImage(to))
        {
            g.InterpolationMode = InterpolationMode.HighQualityBicubic;
            g.PixelOffsetMode = PixelOffsetMode.HighQuality;
            g.DrawImage(from, new Rectangle(Point.Empty, to.Size), 0, 0, from.Width, from.Height, GraphicsUnit.Pixel, how);
        }
    }
    Bitmap Grain()
    {
        if (grain != null) return grain;
        grain = new Bitmap(96, 96, PixelFormat.Format32bppArgb);
        var chance = new Random(7);
        for (var x = 0; x < 96; x++) for (var y = 0; y < 96; y++) grain.SetPixel(x, y, Color.FromArgb(chance.Next(9), chance.Next(2) == 0 ? Color.White : Color.Black));
        return grain;
    }

    const int Rim = 8;
    // One option as a picture, so moving and fading it costs little.
    Bitmap Picture(Chip chip)
    {
        var lit = chip == hot || (chip.Folder != null && path.Contains(chip.Folder));
        var overLive = chip == hot && chip.Live != null && Cursor.Position.X > chip.Box.Right - At(32);
        var key = chip.Text + "\n" + chip.State + chip.Box + lit + overLive;
        Bitmap picture;
        if (drawn.TryGetValue(key, out picture)) return picture;
        int m = At(Rim), w = chip.Box.Width, h = chip.Box.Height, cut = At(10);
        var bad = chip.State == "crashed";
        var tone = bad ? Red : Holo;
        picture = new Bitmap(w + m * 2, h + m * 2, PixelFormat.Format32bppPArgb);
        using (var g = Graphics.FromImage(picture))
        using (var shape = new GraphicsPath())
        {
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.TranslateTransform(m, m);
            shape.AddPolygon(new[] { new Point(cut, 0), new Point(w, 0), new Point(w, h - cut), new Point(w - cut, h), new Point(0, h), new Point(0, cut) });
            for (var glow = 4; glow > 0; glow--) using (var pen = new Pen(Fade(tone, lit ? 34 : 12), At(glow * 3)) { LineJoin = LineJoin.Round }) g.DrawPath(pen, shape);
            if (frost != null) using (var brush = new TextureBrush(frost, WrapMode.Clamp)) { brush.TranslateTransform(frostArea.X - chip.Box.X, frostArea.Y - chip.Box.Y); g.FillPath(brush, shape); }
            using (var brush = new SolidBrush(Fade(bad ? Color.FromArgb(60, 14, 10) : lit ? Color.FromArgb(10, 112, 152) : Color.FromArgb(3, 40, 60), frost == null ? 235 : lit ? 178 : 166))) g.FillPath(brush, shape);
            using (var brush = new LinearGradientBrush(new Rectangle(0, -1, w, h + 2), Fade(Color.FromArgb(200, 245, 255), lit ? 84 : 48), Fade(tone, 6), 80f)) { brush.SetSigmaBellShape(0f, .9f); g.FillPath(brush, shape); }
            using (var brush = new TextureBrush(Grain())) g.FillPath(brush, shape);
            g.SetClip(shape);
            using (var pen = new Pen(Color.FromArgb(15, 0, 6, 12))) for (var y = 1; y < h; y += 3) g.DrawLine(pen, 0, y, w, y);
            g.ResetClip();
            using (var pen = new Pen(Fade(tone, lit ? 220 : 110), At(1))) g.DrawPath(pen, shape);
            using (var pen = new Pen(lit ? Color.White : bad ? Red : Color.FromArgb(143, 234, 255), At(2)))
            {
                g.DrawLines(pen, new[] { new Point(0, cut + At(5)), new Point(0, cut), new Point(cut, 0), new Point(cut + At(5), 0) });
                g.DrawLines(pen, new[] { new Point(w, h - cut - At(5)), new Point(w, h - cut), new Point(w - cut, h), new Point(w - cut - At(5), h) });
            }

            int left = At(14), middle = h / 2, size = At(5);
            var diamond = new[] { new Point(left + size, middle - size), new Point(left + size * 2, middle), new Point(left + size, middle + size), new Point(left, middle) };
            using (var pen = new Pen(ColorOf(chip.State), At(1) * 1.5f)) g.DrawPolygon(pen, diamond);
            if (chip.State != "asleep") using (var brush = new SolidBrush(ColorOf(chip.State))) g.FillPolygon(brush, diamond);

            g.TextRenderingHint = TextRenderingHint.AntiAliasGridFit;
            var sign = chip.Folder != null || chip.Live != null;
            using (var format = new StringFormat(StringFormatFlags.NoWrap) { LineAlignment = StringAlignment.Center, Trimming = StringTrimming.EllipsisCharacter })
            {
                var place = new RectangleF(left + At(17), At(1), w - left - At(sign ? 46 : 22), h);
                using (var brush = new SolidBrush(Fade(tone, 34))) foreach (var off in new[] { new Point(-1, 0), new Point(1, 0), new Point(0, -1), new Point(0, 1), new Point(-2, 0), new Point(2, 0) }) g.DrawString(chip.Text, font, brush, new RectangleF(place.X + off.X, place.Y + off.Y, place.Width, place.Height), format);
                using (var brush = new SolidBrush(Ink)) g.DrawString(chip.Text, font, brush, place, format);
            }
            using (var pen = new Pen(overLive ? Color.White : Holo, At(1) * 1.8f))
            {
                int x = w - At(22), r = At(4);
                if (chip.Folder != null) g.DrawLines(pen, new[] { new Point(x + At(1), middle - r), new Point(x + At(1) + r, middle), new Point(x + At(1), middle + r) });
                else if (chip.Live != null)
                {
                    g.DrawLine(pen, x, middle + r, x + r * 2, middle - r);
                    g.DrawLines(pen, new[] { new Point(x + At(2), middle - r), new Point(x + r * 2, middle - r), new Point(x + r * 2, middle + r - At(2)) });
                }
            }
        }
        return drawn[key] = picture;
    }

    static void Glow(Graphics g, PointF at, float radius, Color middle, Color edge)
    {
        using (var round = new GraphicsPath())
        {
            round.AddEllipse(at.X - radius, at.Y - radius, radius * 2, radius * 2);
            using (var brush = new PathGradientBrush(round) { CenterColor = middle, SurroundColors = new[] { edge }, CenterPoint = at }) g.FillPath(brush, round);
        }
    }
    static void Ring(Graphics g, Color color, PointF at, float radius, float width, float start, float sweep)
    {
        using (var pen = new Pen(color, width)) g.DrawArc(pen, at.X - radius, at.Y - radius, radius * 2, radius * 2, start, sweep);
    }

    // The reactor of the hub's own page: one piece of the ring for each app.
    void DrawIcon(Graphics g, float open, float turn)
    {
        PointF at = center;
        float r = At(28);
        Glow(g, at, r * 1.6f, Fade(Holo, 95 + 70 * open), Fade(Holo, 0));
        Glow(g, at, r * 1.04f, Color.FromArgb(150, 18, 84, 110), Color.FromArgb(205, Night));
        Ring(g, Holo, at, r, At(1) * 1.6f, 0, 360);
        for (var i = 0; i < 24; i++) Ring(g, Fade(Holo, 120), at, r * .9f, At(1) * 1.5f, i * 15 + turn, 4);
        var tops = problem != null ? new List<string> { "asleep" } : apps.Where(app => string.IsNullOrEmpty(app.partOf)).Select(StateOf).ToList();
        float part = 360f / tops.Count, gap = Math.Min(9, part / 4);
        for (var i = 0; i < tops.Count; i++) Ring(g, Fade(ColorOf(tops[i]), tops[i] == "asleep" ? 120 : 240), at, r * .7f, r * .2f, -90 + i * part + gap / 2, tops.Count == 1 ? 360 : part - gap);
        for (var i = 0; i < 3; i++) Ring(g, Fade(Holo, 200), at, r * .5f, At(1) * 1.4f, i * 120 - turn * 2, 74);
        Glow(g, at, r * .48f, Color.White, Fade(Holo, 30));
        Glow(g, at, r * .24f, Color.White, Fade(Color.White, 190));
        // A little light on the glass.
        using (var shine = new GraphicsPath())
        {
            var box = new RectangleF(at.X - r * .72f, at.Y - r * .94f, r * 1.44f, r * .9f);
            shine.AddEllipse(box);
            using (var brush = new LinearGradientBrush(box, Fade(Color.White, 62), Fade(Color.White, 0), 90f)) g.FillPath(brush, shine);
        }
    }

    void Draw()
    {
        var now = clock.ElapsedMilliseconds;
        var shown = closing < 0 ? 1f : still ? 0f : 1 - Ease((now - closing) / 140.0);
        int r = At(46), m = At(Rim);
        var area = new Rectangle(center.X - r, center.Y - r, r * 2, r * 2);
        foreach (var chip in fans.SelectMany(fan => fan.Chips)) area = Rectangle.Union(area, Rectangle.Inflate(chip.Box, m, m));
        Present(area, g =>
        {
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.TranslateTransform(-area.X, -area.Y);
            foreach (var fan in fans)
            {
                var part = (still ? 1 : Ease((now - fan.Born) / 260.0)) * shown;
                int near = fan.From.X, far = fan.Beam.Skip(1).Select(point => point.X).OrderByDescending(x => Math.Abs(x - near)).First();
                if (part < .02 || near == far) continue;
                using (var brush = new LinearGradientBrush(new Point(near + Math.Sign(near - far), 0), new Point(far + Math.Sign(far - near), 0), Fade(Holo, 105 * part), Fade(Holo, 16 * part))) g.FillPolygon(brush, fan.Beam);
            }
            foreach (var fan in fans) foreach (var chip in fan.Chips)
            {
                var part = still ? 1 : Ease((now - chip.Born) / 240.0);
                if (part * shown < .02) continue;
                var picture = Picture(chip);
                // Out of the point it belongs to.
                var x = chip.Box.X - m + (int)((fan.From.X - chip.Box.X - chip.Box.Width / 2) * (1 - part) * .8);
                var y = chip.Box.Y - m + (int)((fan.From.Y - chip.Box.Y - chip.Box.Height / 2) * (1 - part));
                var to = new Rectangle(x, y, picture.Width, picture.Height);
                using (var how = new ImageAttributes())
                {
                    how.SetColorMatrix(new ColorMatrix { Matrix33 = part * shown });
                    g.DrawImage(picture, to, 0, 0, picture.Width, picture.Height, GraphicsUnit.Pixel, how);
                }
            }
            DrawIcon(g, path.Count == 0 ? 0 : shown, path.Count == 0 || still ? 0 : (now - fans[0].Born) * .018f);
        });
    }

    // Gives Windows the picture of the whole window, with how see-through each point is.
    void Present(Rectangle area, Action<Graphics> draw)
    {
        var header = new BitmapHeader { Size = 40, Width = area.Width, Height = -area.Height, Planes = 1, Bits = 32 };
        IntPtr data, screen = GetDC(IntPtr.Zero), memory = CreateCompatibleDC(screen), bitmap = CreateDIBSection(screen, ref header, 0, out data, IntPtr.Zero, 0), before = SelectObject(memory, bitmap);
        try
        {
            using (var picture = new Bitmap(area.Width, area.Height, area.Width * 4, PixelFormat.Format32bppPArgb, data)) using (var g = Graphics.FromImage(picture)) draw(g);
            Point to = area.Location, from = Point.Empty;
            var size = area.Size;
            var blend = 0x01FF0000; // use the alpha of each point
            UpdateLayeredWindow(Handle, screen, ref to, ref size, memory, ref from, 0, ref blend, 2);
        }
        finally { SelectObject(memory, before); DeleteObject(bitmap); DeleteDC(memory); ReleaseDC(IntPtr.Zero, screen); }
    }

    // ---- Addresses and settings

    void OpenHub() { Open(hub == null ? null : hub.AbsoluteUri); }
    static void Open(string link)
    {
        if (Parse(link) == null) return;
        try { Process.Start(Parse(link).AbsoluteUri); } catch (Exception error) { MessageBox.Show(error.Message, "App Hub"); }
    }

    async void AskAddress()
    {
        var text = Microsoft.VisualBasic.Interaction.InputBox("The address of your hub, such as https://my-computer.my-network.ts.net", "App Hub", hub == null ? "" : hub.AbsoluteUri);
        if (Parse(text) == null) { if (hub == null) problem = "Right-click to set the address"; return; }
        hub = Parse(text);
        Save("Address", hub.AbsoluteUri);
        apps.Clear(); problem = "Connecting";
        await Refill();
    }

    // Only web addresses, because Windows would also start a program from here.
    static Uri Parse(string text)
    {
        text = (text ?? "").Trim();
        if (text == "") return null;
        if (!text.Contains("://")) text = (text.StartsWith("localhost") || text.StartsWith("127.") ? "http://" : "https://") + text;
        Uri uri;
        return Uri.TryCreate(text, UriKind.Absolute, out uri) && (uri.Scheme == "https" || uri.Scheme == "http") ? uri : null;
    }
    // The address can be put in when it is built.
    static string BuiltIn()
    {
        using (var from = Assembly.GetExecutingAssembly().GetManifestResourceStream("hub")) return from == null ? null : new StreamReader(from).ReadToEnd();
    }
    static string Saved(string name) { return Registry.GetValue(@"HKEY_CURRENT_USER\" + Key, name, null) as string; }
    static void Save(string name, string value) { Registry.SetValue(@"HKEY_CURRENT_USER\" + Key, name, value); }

    static string Program { get { return "\"" + Application.ExecutablePath + "\""; } }
    static bool StartsWithWindows() { return Registry.GetValue(@"HKEY_CURRENT_USER\" + RunKey, "App Hub widget", null) as string == Program; }
    static void StartWithWindows(bool on)
    {
        using (var run = Registry.CurrentUser.CreateSubKey(RunKey)) if (on) run.SetValue("App Hub widget", Program); else run.DeleteValue("App Hub widget", false);
    }

    protected override void WndProc(ref Message m)
    {
        base.WndProc(ref m);
        // Moved to a screen with another scale.
        if (m.Msg == 0x02E0) { SetScale((int)(m.WParam.ToInt64() & 0xFFFF)); Arrange(); Draw(); }
    }

    [StructLayout(LayoutKind.Sequential)] struct BitmapHeader { public int Size, Width, Height; public short Planes, Bits; public int Compression, ImageSize, X, Y, Used, Important; }
    [DllImport("user32.dll")] static extern int GetDpiForWindow(IntPtr window);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindow(string type, string title);
    [DllImport("user32.dll")] static extern IntPtr SetWindowLongPtr(IntPtr window, int index, IntPtr value);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int width, int height, uint flags);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll")] static extern bool SystemParametersInfo(uint action, uint number, out bool value, uint save);
    [DllImport("user32.dll")] static extern bool UpdateLayeredWindow(IntPtr window, IntPtr screen, ref Point to, ref Size size, IntPtr source, ref Point from, int key, ref int blend, int flags);
    [DllImport("user32.dll")] static extern IntPtr GetDC(IntPtr window);
    [DllImport("user32.dll")] static extern int ReleaseDC(IntPtr window, IntPtr dc);
    [DllImport("gdi32.dll")] static extern IntPtr CreateCompatibleDC(IntPtr dc);
    [DllImport("gdi32.dll")] static extern bool DeleteDC(IntPtr dc);
    [DllImport("gdi32.dll")] static extern IntPtr CreateDIBSection(IntPtr dc, ref BitmapHeader header, uint colors, out IntPtr data, IntPtr section, uint offset);
    [DllImport("gdi32.dll")] static extern IntPtr SelectObject(IntPtr dc, IntPtr thing);
    [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr thing);
}
