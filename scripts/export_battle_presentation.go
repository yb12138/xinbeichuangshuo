//go:build ignore

// Read-only exporter for the battle presentation inventory. Run this file alone.
package main

import (
	"encoding/json"
	"go/ast"
	"go/parser"
	"go/token"
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"sort"
	"strconv"
	"strings"

	"starcup-engine/internal/data"
	"starcup-engine/internal/engine/rolecatalog"
	"starcup-engine/internal/model"
)

type ref struct {
	File   string `json:"file"`
	Line   int    `json:"line"`
	Symbol string `json:"symbol,omitempty"`
}
type caseBody struct {
	Source       ref      `json:"source"`
	EndLine      int      `json:"end_line"`
	SharedValues []string `json:"shared_values"`
}
type function struct {
	Ref        ref                   `json:"ref"`
	EndLine    int                   `json:"end_line"`
	Name       string                `json:"name"`
	Calls      []string              `json:"calls"`
	Strings    []string              `json:"strings"`
	Choices    []string              `json:"choices"`
	Cases      map[string][]string   `json:"cases,omitempty"`
	CaseBodies map[string][]caseBody `json:"case_bodies,omitempty"`
}
type flow struct {
	ID      string     `json:"id"`
	Source  ref        `json:"source"`
	Choices []string   `json:"choices"`
	Steps   []flowStep `json:"steps"`
}
type flowStep struct {
	ID           string `json:"id"`
	ChoiceType   string `json:"choice_type"`
	CancelPolicy string `json:"cancel_policy"`
}
type hook struct {
	SkillID string `json:"skill_id"`
	Timing  string `json:"timing"`
	Source  *ref   `json:"source"`
}
type skill struct {
	Definition model.SkillDefinition `json:"definition"`
	Handler    *ref                  `json:"handler"`
	Checker    *ref                  `json:"checker"`
}
type role struct {
	ID                string            `json:"id"`
	Name              string            `json:"name"`
	Skills            []skill           `json:"skills"`
	RegisteredSkills  []string          `json:"registered_skills"`
	RegisteredChoices []string          `json:"registered_choices"`
	ChoiceRoutes      map[string]string `json:"choice_routes"`
	Hooks             []hook            `json:"hooks"`
	Functions         []function        `json:"functions"`
	Flows             []flow            `json:"flows"`
}

var root string

func relative(file string) string {
	p, err := filepath.Rel(root, file)
	if err != nil {
		return file
	}
	return filepath.ToSlash(p)
}
func codeRef(fn interface{}) *ref {
	v := reflect.ValueOf(fn)
	if !v.IsValid() || v.Kind() != reflect.Func || v.IsNil() {
		return nil
	}
	f := runtime.FuncForPC(v.Pointer())
	if f == nil {
		return nil
	}
	file, line := f.FileLine(v.Pointer())
	if strings.HasPrefix(file, "<") {
		return nil
	}
	return &ref{relative(file), line, f.Name()}
}
func unique(xs []string) []string {
	m := map[string]bool{}
	for _, x := range xs {
		if x != "" {
			m[x] = true
		}
	}
	out := make([]string, 0, len(m))
	for x := range m {
		out = append(out, x)
	}
	sort.Strings(out)
	return out
}
func str(e ast.Expr, constants map[string]string) string {
	switch x := e.(type) {
	case *ast.BasicLit:
		if x.Kind == token.STRING {
			s, _ := strconv.Unquote(x.Value)
			return s
		}
	case *ast.Ident:
		return constants[x.Name]
	}
	return ""
}
func callNames(n ast.Node) []string {
	out := []string{}
	ast.Inspect(n, func(n ast.Node) bool {
		if c, ok := n.(*ast.CallExpr); ok {
			if i, ok := c.Fun.(*ast.Ident); ok {
				out = append(out, i.Name)
			}
		}
		return true
	})
	return unique(out)
}
func choices(n ast.Node, constants map[string]string) []string {
	out := []string{}
	ast.Inspect(n, func(n ast.Node) bool {
		switch x := n.(type) {
		case *ast.KeyValueExpr:
			key := str(x.Key, constants)
			if id, ok := x.Key.(*ast.Ident); ok {
				key = id.Name
			}
			if key == "choice_type" || key == "ChoiceType" {
				out = append(out, str(x.Value, constants))
			}
		case *ast.AssignStmt:
			for i, lhs := range x.Lhs {
				if ix, ok := lhs.(*ast.IndexExpr); ok && str(ix.Index, constants) == "choice_type" && i < len(x.Rhs) {
					out = append(out, str(x.Rhs[i], constants))
				}
			}
		}
		return true
	})
	return unique(out)
}
func flowSteps(n ast.Node, constants map[string]string) []flowStep {
	out := []flowStep{}
	ast.Inspect(n, func(n ast.Node) bool {
		if literal, ok := n.(*ast.CompositeLit); ok {
			step := flowStep{}
			for _, field := range literal.Elts {
				kv, ok := field.(*ast.KeyValueExpr)
				if !ok {
					continue
				}
				key, ok := kv.Key.(*ast.Ident)
				if !ok {
					continue
				}
				switch key.Name {
				case "ID":
					step.ID = str(kv.Value, constants)
				case "ChoiceType":
					step.ChoiceType = str(kv.Value, constants)
				case "CancelPolicy":
					step.CancelPolicy = str(kv.Value, constants)
					if selector, ok := kv.Value.(*ast.SelectorExpr); ok {
						step.CancelPolicy = selector.Sel.Name
					}
				}
			}
			if step.ChoiceType != "" {
				out = append(out, step)
			}
		}
		return true
	})
	return out
}
func scanDirectory(dir string) ([]function, []flow) {
	fset := token.NewFileSet()
	entries, err := os.ReadDir(dir)
	if err != nil {
		panic(err)
	}
	files := []*ast.File{}
	constants := map[string]string{}
	for _, entry := range entries {
		if entry.IsDir() || !strings.HasSuffix(entry.Name(), ".go") || strings.HasSuffix(entry.Name(), "_test.go") {
			continue
		}
		file, err := parser.ParseFile(fset, filepath.Join(dir, entry.Name()), nil, 0)
		if err != nil {
			panic(err)
		}
		files = append(files, file)
		ast.Inspect(file, func(n ast.Node) bool {
			if vs, ok := n.(*ast.ValueSpec); ok {
				for i, name := range vs.Names {
					if i < len(vs.Values) {
						if value := str(vs.Values[i], constants); value != "" {
							constants[name.Name] = value
						}
					}
				}
			}
			return true
		})
	}
	functions := []function{}
	flows := []flow{}
	for _, file := range files {
		ast.Inspect(file, func(n ast.Node) bool {
			if fn, ok := n.(*ast.FuncDecl); ok && fn.Body != nil {
				pos := fset.Position(fn.Pos())
				item := function{Ref: ref{relative(pos.Filename), pos.Line, fn.Name.Name}, EndLine: fset.Position(fn.End()).Line, Name: fn.Name.Name, Calls: callNames(fn.Body), Choices: choices(fn.Body, constants), Strings: []string{}, Cases: map[string][]string{}, CaseBodies: map[string][]caseBody{}}
				ast.Inspect(fn.Body, func(child ast.Node) bool {
					if lit, ok := child.(*ast.BasicLit); ok && lit.Kind == token.STRING {
						item.Strings = append(item.Strings, str(lit, constants))
					}
					if cc, ok := child.(*ast.CaseClause); ok {
						for _, e := range cc.List {
							key := str(e, constants)
							if key != "" {
								for _, stmt := range cc.Body {
									item.Cases[key] = append(item.Cases[key], callNames(stmt)...)
								}
								item.Cases[key] = unique(item.Cases[key])
								if len(cc.Body) > 0 {
									start := fset.Position(cc.Body[0].Pos())
									end := fset.Position(cc.Body[len(cc.Body)-1].End())
									shared := []string{}
									for _, value := range cc.List {
										if label := str(value, constants); label != "" {
											shared = append(shared, label)
										}
									}
									item.CaseBodies[key] = append(item.CaseBodies[key], caseBody{ref{relative(start.Filename), start.Line, fn.Name.Name}, end.Line, shared})
								}
							}
						}
					}
					return true
				})
				item.Strings = unique(item.Strings)
				functions = append(functions, item)
				return false
			}
			if c, ok := n.(*ast.CallExpr); ok && len(c.Args) >= 2 {
				if sel, ok := c.Fun.(*ast.SelectorExpr); ok && (sel.Sel.Name == "MustNewPromptFlowRuntime" || sel.Sel.Name == "NewPromptFlowRuntime") {
					pos := fset.Position(c.Pos())
					flows = append(flows, flow{str(c.Args[0], constants), ref{relative(pos.Filename), pos.Line, sel.Sel.Name}, choices(c.Args[1], constants), flowSteps(c.Args[1], constants)})
				}
			}
			return true
		})
	}
	sort.Slice(functions, func(i, j int) bool {
		if functions[i].Ref.File == functions[j].Ref.File {
			return functions[i].Ref.Line < functions[j].Ref.Line
		}
		return functions[i].Ref.File < functions[j].Ref.File
	})
	sort.Slice(flows, func(i, j int) bool { return flows[i].ID < flows[j].ID })
	return functions, flows
}
func main() {
	var err error
	root, err = os.Getwd()
	if err != nil {
		panic(err)
	}
	registry := rolecatalog.BuildRoleRegistry()
	out := struct {
		Roles           []role     `json:"roles"`
		RegisteredRoles []string   `json:"registered_roles"`
		CommonFunctions []function `json:"common_functions"`
	}{Roles: []role{}, RegisteredRoles: []string{}}
	for _, entry := range registry.Entries() {
		out.RegisteredRoles = append(out.RegisteredRoles, entry.ID)
	}
	for _, character := range data.GetCharacters() {
		entry := registry.Entry(character.ID)
		r := role{ID: character.ID, Name: character.Name, Skills: []skill{}, RegisteredSkills: []string{}, RegisteredChoices: []string{}, Hooks: []hook{}}
		for _, s := range character.Skills {
			var handler *ref
			for _, registered := range entry.Skills {
				if registered.ID == s.ID && registered.Handler != nil {
					method, ok := reflect.TypeOf(registered.Handler).MethodByName("Execute")
					if ok {
						handler = codeRef(method.Func.Interface())
					}
				}
			}
			r.Skills = append(r.Skills, skill{s, handler, codeRef(entry.SkillUsabilityCheckers[s.ID])})
		}
		for _, registered := range entry.Skills {
			r.RegisteredSkills = append(r.RegisteredSkills, registered.ID)
		}
		for _, choice := range entry.ChoiceSpecs {
			r.RegisteredChoices = append(r.RegisteredChoices, choice.ChoiceType)
		}
		for _, h := range entry.TimingHookSpecs {
			r.Hooks = append(r.Hooks, hook{h.SkillID, string(h.Timing), codeRef(h.Hook)})
		}
		r.ChoiceRoutes = map[string]string{}
		for choice, spec := range entry.ChoiceRouteSpecs {
			r.ChoiceRoutes[choice] = spec.SkillID
		}
		r.RegisteredSkills = unique(r.RegisteredSkills)
		r.RegisteredChoices = unique(r.RegisteredChoices)
		r.Functions, r.Flows = scanDirectory(filepath.Join(root, "internal", "engine", "player", character.ID))
		out.Roles = append(out.Roles, r)
	}
	sort.Slice(out.Roles, func(i, j int) bool { return out.Roles[i].ID < out.Roles[j].ID })
	out.CommonFunctions, _ = scanDirectory(filepath.Join(root, "internal", "engine"))
	encoder := json.NewEncoder(os.Stdout)
	encoder.SetIndent("", "  ")
	if err := encoder.Encode(out); err != nil {
		panic(err)
	}
}
